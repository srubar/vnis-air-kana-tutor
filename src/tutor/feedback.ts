// Every user-facing feedback message is generated here from the matcher's structured output
// — the matcher itself returns no strings.
import type { AttemptResult, StrokeError, StrokeVerdict } from "../core/types.ts";
import type { Placement } from "../matcher/free.ts";

export type Feedback = { tone: "good" | "bad" | "info"; text: string; strokeIndex?: number };

const ordinal = (i: number): string => `stroke ${i + 1}`;
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Most teachable error first, so one message can carry the main point. */
const PRIORITY: StrokeError[] = ["missing", "extra", "merged", "split", "order", "reversed", "wrongStart", "missingBend", "direction", "shape", "placement"];

export function strokeMessage(error: StrokeError, v: StrokeVerdict, opts: { isLoop?: boolean; guided?: boolean } = {}): string {
  const s = v.refIndex !== null ? ordinal(v.refIndex) : "a stroke";
  switch (error) {
    case "reversed":
      return `${cap(s)} goes the other way — start from the other end.`;
    case "wrongStart":
      return opts.guided ? `That's not where ${s} starts — is it a different stroke?` : `${cap(s)} starts in the wrong place.`;
    case "missingBend":
      return opts.isLoop ? `${cap(s)} needs its loop.` : `${cap(s)} needs a bend or hook — look at the ring.`;
    case "direction":
      return `${cap(s)} heads the wrong way.`;
    case "shape":
      return `${cap(s)}: close, but the shape or length is off.`;
    case "order":
      return `${cap(s)} was drawn out of order.`;
    case "missing":
      return `${cap(s)} is missing.`;
    case "extra":
      return "There is an extra stroke.";
    case "merged": {
      const refs = v.refIndices ?? [v.refIndex ?? 0];
      return `Strokes ${refs.map((r) => r + 1).join(" and ")} are separate — lift your pen in between.`;
    }
    case "split":
      return `${cap(s)} is one stroke — don't lift your pen in the middle.`;
    case "placement":
      return "Right shape, wrong size or place.";
  }
}

/** "too small and too far left" from a free-mode re-fit. */
export function placementMessage(p: Placement): string {
  const parts: string[] = [];
  if (p.scale < 0.8) parts.push("too small");
  else if (p.scale > 1.25) parts.push("too big");
  const horizontal = p.dx < -0.08 ? "too far left" : p.dx > 0.08 ? "too far right" : "";
  const vertical = p.dy < -0.08 ? "too high" : p.dy > 0.08 ? "too low" : "";
  const where = [horizontal, vertical].filter(Boolean).join(" and ");
  if (where) parts.push(where);
  return parts.length > 0 ? `Right shape, but ${parts.join(", ")} — use the whole box.` : "Right shape, but not where it belongs in the box.";
}

/** Guided mode: the message after one stroke. */
export function guidedStrokeFeedback(v: StrokeVerdict, accepted: boolean, isLoop: boolean): Feedback {
  if (accepted) return { tone: "good", text: "✓", strokeIndex: v.refIndex ?? undefined };
  const error = v.errors[0] ?? "shape";
  return { tone: "bad", text: strokeMessage(error, v, { isLoop, guided: true }), strokeIndex: v.refIndex ?? undefined };
}

/** The report after a whole attempt (both modes). */
export function attemptFeedback(result: AttemptResult & { placement?: Placement }, target: string, loopStrokes: ReadonlySet<number> = new Set()): Feedback[] {
  const messages: Feedback[] = [];
  if (result.passed) {
    const flawless = result.misses === 0 && result.hintsUsed === 0;
    messages.push({ tone: "good", text: flawless ? `${target} — perfect!` : `${target} — done.` });
    return messages;
  }
  if (result.gaveUp) messages.push({ tone: "info", text: `Watch how ${target} is written, then try again later.` });
  if (result.confusedWith) {
    messages.push({ tone: "bad", text: `This looks like ${result.confusedWith}, not ${target} — compare the stroke directions and shapes.` });
  }
  if (result.mode === "free") {
    const flagged = result.strokes
      .flatMap((v) => v.errors.map((e) => ({ v, e })))
      .sort((a, b) => PRIORITY.indexOf(a.e) - PRIORITY.indexOf(b.e));
    for (const { v, e } of flagged) {
      const text = e === "placement" && result.placement ? placementMessage(result.placement) : strokeMessage(e, v, { isLoop: v.refIndex !== null && loopStrokes.has(v.refIndex) });
      if (!messages.some((m) => m.text === text)) messages.push({ tone: "bad", text, strokeIndex: v.refIndex ?? undefined });
    }
  } else if (!result.gaveUp) {
    messages.push({ tone: "info", text: `${target} took ${result.misses} miss${result.misses === 1 ? "" : "es"}.` });
  }
  return messages.slice(0, 4);
}
