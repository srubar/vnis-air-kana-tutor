// Replay of a logged attempt with a (possibly changed) config: air attempts re-run the
// pen detector, debounce, smoothing and trim over the logged raw landmarks; every attempt is re-graded
// by the matcher. Pure, so the dev page, scripts and tests share it.
import type { AttemptResult, PenDetectorId, Point, Vec2 } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { AirPenCore, unflattenLandmarks, type PenEvent } from "../input/air/airPenCore.ts";
import { createDetector, OverrideDetector } from "../input/air/penDetectors.ts";
import { GuidedAttempt } from "../matcher/guided.ts";
import { gradeFree, type ReferenceCharacter } from "../matcher/free.ts";
import type { AttemptAction, AttemptLogEntry } from "../storage/logTypes.ts";

export type ReplayResult = { strokes: Point[][]; result: AttemptResult };

/** The strokes an air attempt yields with this config (and optionally another detector). */
export function replayAirStrokes(entry: AttemptLogEntry, config: Config, detectorId?: PenDetectorId): Point[][] {
  if (!entry.frames || !entry.mapping) return entry.strokes;
  const id = detectorId ?? entry.penDetector ?? "pinch";
  const detector = createDetector(id, () => config);
  const mapping = entry.mapping;
  const core = new AirPenCore(detector, () => config, () => mapping);
  const strokes: Point[][] = [];
  const collect = (events: PenEvent[]): void => {
    for (const e of events) if (e.type === "end") strokes.push(e.stroke);
  };
  for (const frame of entry.frames) {
    // The override's pen state is a key/touch, not in the landmarks: replay the logged one.
    if (detector instanceof OverrideDetector) detector.pressed = frame.rawDown === true;
    collect(core.step({ t: frame.t, landmarks: frame.landmarks ? unflattenLandmarks(frame.landmarks) : null }).events);
  }
  collect(core.flush());
  return strokes;
}

/** Grades a stroke sequence the way the live session did: guided stroke by stroke (with the logged
 *  hint presses and give-up at their positions), free as a whole. */
export function gradeStrokes(entry: Pick<AttemptLogEntry, "char" | "mode" | "source" | "penDetector">, reference: ReferenceCharacter,
  strokes: Point[][], actions: AttemptAction[], config: Config, lookalikes: ReferenceCharacter[] = []): AttemptResult {
  if (entry.mode === "free") {
    const duration = strokes.length > 0 ? strokes[strokes.length - 1][strokes[strokes.length - 1].length - 1].t - strokes[0][0].t : undefined;
    return gradeFree(reference, strokes as Vec2[][], config, { source: entry.source, penDetector: entry.penDetector, lookalikes, durationMs: duration });
  }
  const attempt = new GuidedAttempt(entry.char, reference.samples, config, entry.source, entry.penDetector);
  const applyActions = (drawn: number): void => {
    for (const a of actions) {
      if (a.afterStrokes !== drawn) continue;
      if (a.type === "hint") attempt.requestHint();
      else attempt.giveUp();
    }
  };
  applyActions(0);
  strokes.forEach((stroke, i) => {
    if (!attempt.done && !attempt.gaveUp) attempt.submit(stroke);
    applyActions(i + 1);
  });
  return attempt.result();
}

export function replayAttempt(entry: AttemptLogEntry, reference: ReferenceCharacter, config: Config,
  options: { detector?: PenDetectorId; lookalikes?: ReferenceCharacter[] } = {}): ReplayResult {
  const strokes = entry.source === "air" ? replayAirStrokes(entry, config, options.detector) : entry.strokes;
  return { strokes, result: gradeStrokes(entry, reference, strokes, entry.actions, config, options.lookalikes) };
}

/** Do two results agree on what matters for the evaluation? */
export function sameOutcome(a: AttemptResult, b: AttemptResult): boolean {
  const errs = (r: AttemptResult): string => r.strokes.map((s) => `${s.refIndex}:${s.drawnIndex}:${s.errors.join("+")}`).join("|");
  return a.passed === b.passed && a.misses === b.misses && (a.confusedWith ?? "") === (b.confusedWith ?? "") && errs(a) === errs(b);
}
