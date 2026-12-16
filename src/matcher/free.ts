// Free mode: the learner draws the whole character, then gets a full report.
//
// 1. Align drawn strokes to reference strokes in place (graded where they were drawn).
// 2. Diagnose: wrong order, missing / extra, merged / split, and the judge's verdict per matched pair.
// 3. If the in-place grade fails, re-fit the drawing (bounding box onto the reference's, aspect kept,
//    centred) and grade again: passing re-fitted means a placement / proportion error, not a shape one.
// 4. Confusion check: score the drawing against the character's look-alikes.
import type { AttemptResult, InputSource, StrokeError, StrokeVerdict, Vec2 } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { debugEnabled, dlog } from "../core/debugLog.ts";
import { boundingBox, polylineLength } from "../core/geometry.ts";
import { analyzeCharacter } from "./reference.ts";
import { align, alignmentCost, type Alignment, type AlignContext, type AlignmentMethod } from "./align.ts";
import { diagOf, errorsOf, judgeTrace } from "./judge.ts";

export type ReferenceCharacter = { char: string; samples: Vec2[][] };

export type Placement = { scale: number; dx: number; dy: number };

export type FreeGrade = {
  alignment: Alignment;
  strokes: StrokeVerdict[];
  passed: boolean;
  score: number;
  cost: number;
};

export type FreeOptions = {
  source: InputSource;
  penDetector?: string;
  method?: AlignmentMethod;
  /** Look-alike characters to score the drawing against (confusion check). */
  lookalikes?: ReferenceCharacter[];
  durationMs?: number;
};

export type FreeResult = AttemptResult & { placement?: Placement; refitStrokes?: StrokeVerdict[] };

/** Indices of a longest increasing subsequence (by value) — the pairs drawn in a consistent order. */
function longestIncreasing(values: number[]): Set<number> {
  const n = values.length;
  const length = new Array<number>(n).fill(1);
  const previous = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < i; k++) {
      if (values[k] < values[i] && length[k] + 1 > length[i]) {
        length[i] = length[k] + 1;
        previous[i] = k;
      }
    }
  }
  let best = -1;
  for (let i = 0; i < n; i++) if (best < 0 || length[i] > length[best]) best = i;
  const keep = new Set<number>();
  for (let i = best; i >= 0; i = previous[i]) keep.add(i);
  return keep;
}

/** Grades a drawing in place against one character. `trace` names the pass in the debug trace
 *  ("in place", "refit", "look-alike …"); per-pair judge details are logged unless it is a look-alike. */
export function gradeDrawing(reference: ReferenceCharacter, drawn: Vec2[][], config: Config, method: AlignmentMethod, trace?: string): FreeGrade {
  const ctx: AlignContext = {
    refs: analyzeCharacter(reference.char, reference.samples, config),
    refStrokes: reference.samples,
    drawn: drawn.filter((s) => s.length > 0),
    config,
  };
  const alignment = align(ctx, method);
  const inOrder = longestIncreasing(alignment.pairs.map((p) => p.drawn[0]));
  const strokes: StrokeVerdict[] = alignment.pairs.map((pair, k) => {
    const errors: StrokeError[] = [];
    if (pair.refs.length > 1) errors.push("merged");
    if (pair.drawn.length > 1) errors.push("split");
    if (!inOrder.has(k)) errors.push("order");
    errors.push(...errorsOf(pair.result.verdict));
    return {
      refIndex: pair.refs[0],
      drawnIndex: pair.drawn[0],
      refIndices: pair.refs.length > 1 ? pair.refs : undefined,
      drawnIndices: pair.drawn.length > 1 ? pair.drawn : undefined,
      errors,
      cost: pair.cost,
      diag: diagOf(pair.result),
    };
  });
  for (const i of alignment.missing) strokes.push({ refIndex: i, drawnIndex: null, errors: ["missing"], cost: config.free_unmatched_cost });
  for (const j of alignment.extra) strokes.push({ refIndex: null, drawnIndex: j, errors: ["extra"], cost: config.free_unmatched_cost });
  strokes.sort((a, b) => (a.refIndex ?? 1e9) - (b.refIndex ?? 1e9) || (a.drawnIndex ?? 1e9) - (b.drawnIndex ?? 1e9));
  const refCount = reference.samples.length;
  const okRefs = alignment.pairs.filter((p, k) => p.result.verdict === "ok" && inOrder.has(k) && p.refs.length === 1 && p.drawn.length === 1).length;
  const flawed = strokes.filter((s) => s.errors.length > 0).length;
  const score = Math.max(0, Math.min(1, okRefs / refCount - 0.15 * alignment.extra.length));
  const grade = { alignment, strokes, passed: flawed === 0, score, cost: alignmentCost(alignment, config) };
  if (trace && debugEnabled("free")) traceGrade(reference, ctx, grade, method, trace);
  return grade;
}

/** Debug trace of one grading pass: the alignment (reference ← drawn strokes, 1-based, with cost and
 *  errors), then the judge's measurements for every pair. */
function traceGrade(reference: ReferenceCharacter, ctx: AlignContext, grade: FreeGrade, method: AlignmentMethod, pass: string): void {
  const list = (indices: number[]): string => indices.map((i) => i + 1).join(",");
  const errorsOfPair = (p: FreeGrade["alignment"]["pairs"][number]): string =>
    grade.strokes.find((s) => s.refIndex === p.refs[0] && s.drawnIndex === p.drawn[0])?.errors.join("+") || "ok";
  const pairs = grade.alignment.pairs.map((p) => `r${list(p.refs)}←d${list(p.drawn)} ${p.cost.toFixed(2)} ${errorsOfPair(p)}`);
  dlog("free", null, `${pass} ${reference.char}: ${grade.passed ? "pass" : "fail"}`, {
    method, cost: grade.cost, score: grade.score, drawn: ctx.drawn.length, refs: reference.samples.length,
    pairs: pairs.join("; "), missing: list(grade.alignment.missing) || null, extra: list(grade.alignment.extra) || null,
  });
  if (pass.startsWith("look-alike")) return;
  for (const p of grade.alignment.pairs) {
    const drawnLength = p.drawn.reduce((sum, j) => sum + polylineLength(ctx.drawn[j]), 0);
    dlog("free", null, `  ${pass} r${list(p.refs)}←d${list(p.drawn)}`, { ...judgeTrace(ctx.refs[p.refs[0]], p.result, ctx.config, drawnLength), cost: p.cost });
  }
}

/** The drawing scaled (aspect kept) and moved so its bounding box sits on the reference's. */
export function refit(drawn: Vec2[][], reference: Vec2[][]): { strokes: Vec2[][]; placement: Placement } {
  const d = boundingBox(drawn);
  const r = boundingBox(reference);
  const drawnSize = Math.max(d.maxX - d.minX, d.maxY - d.minY);
  const refSize = Math.max(r.maxX - r.minX, r.maxY - r.minY);
  const factor = drawnSize > 1e-6 ? refSize / drawnSize : 1;
  const dc = { x: (d.minX + d.maxX) / 2, y: (d.minY + d.maxY) / 2 };
  const rc = { x: (r.minX + r.maxX) / 2, y: (r.minY + r.maxY) / 2 };
  return {
    strokes: drawn.map((s) => s.map((p) => ({ x: rc.x + (p.x - dc.x) * factor, y: rc.y + (p.y - dc.y) * factor }))),
    // How the drawing differs from the reference: drawn = reference scaled by `scale`, moved by (dx, dy).
    placement: { scale: factor > 0 ? 1 / factor : 1, dx: dc.x - rc.x, dy: dc.y - rc.y },
  };
}

export function gradeFree(reference: ReferenceCharacter, drawn: Vec2[][], config: Config, options: FreeOptions): FreeResult {
  const method = options.method ?? (config.free_alignment as AlignmentMethod);
  const strokes = drawn.filter((s) => s.length >= 2);
  const inPlace = gradeDrawing(reference, strokes, config, method, "in place");
  const base = {
    char: reference.char,
    mode: "free" as const,
    source: options.source,
    penDetector: options.penDetector,
    hintsUsed: 0,
    maxHintTier: 1,
    durationMs: options.durationMs,
  };
  if (inPlace.passed || strokes.length === 0) {
    return { ...base, passed: inPlace.passed, score: inPlace.score, misses: 0, strokes: inPlace.strokes };
  }

  const fitted = refit(strokes, reference.samples);
  dlog("free", null, "refit", { ...fitted.placement });
  const refitted = gradeDrawing(reference, fitted.strokes, config, method, "refit");
  if (refitted.passed) {
    // Right shape, wrong size or place: one attempt-level placement verdict on top of the strokes.
    return {
      ...base,
      passed: false,
      score: 0.7 * refitted.score,
      misses: 1,
      strokes: [{ refIndex: null, drawnIndex: null, errors: ["placement"], cost: 0 }, ...refitted.strokes],
      placement: fitted.placement,
      refitStrokes: refitted.strokes,
    };
  }

  const result: FreeResult = {
    ...base,
    passed: false,
    score: inPlace.score,
    misses: inPlace.strokes.filter((s) => s.errors.length > 0).length,
    strokes: inPlace.strokes,
  };
  // Confusion: a look-alike that fits the drawing better than the target (both graded re-fitted, so a
  // badly placed drawing is still recognised by its shape).
  let bestCost = Math.min(inPlace.cost, refitted.cost);
  for (const other of options.lookalikes ?? []) {
    const otherFit = refit(strokes, other.samples);
    const otherGrade = gradeDrawing(other, otherFit.strokes, config, method, `look-alike ${other.char}`);
    const otherCost = otherGrade.passed ? otherGrade.cost - 1000 : otherGrade.cost;
    dlog("free", null, `look-alike ${other.char} vs best`, { cost: otherGrade.cost, passed: otherGrade.passed, bestCost, wins: otherCost < bestCost });
    if (otherCost < bestCost) {
      bestCost = otherCost;
      result.confusedWith = other.char;
    }
  }
  if (result.confusedWith) dlog("free", null, `confused with ${result.confusedWith}`, { target: reference.char });
  return result;
}
