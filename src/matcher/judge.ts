// Per-stroke judge.
//
// Judges one drawn stroke against its reference. Both live in the unit writing square, so every
// threshold is canvas- and DPI-independent. Strokes are graded where they were drawn: the position of
// a stroke in the square is part of the character.
//
// The checks run from the most teachable to the least and the first failure is the verdict:
//   1. start point — reversed stroke / wrong start point (the other stroke of a crossing pair)
//   2. overshoot   — a straight tail past the reference end that keeps the stroke's final direction is
//                    clipped, then the end point is checked
//   3. corners     — every required bend or hook of the reference must be turned by the learner
//   4. bulge       — a stroke without required corners that bows well away from its chord (く, し, つ)
//                    must be drawn bowed, not as a straight line
//   5. direction   — each segment between corners must head the right way
//   6. shape       — mean point distance, with the drawing's own small offset removed first
//
// Two stroke classes bypass parts of that pipeline:
// - Short strokes (dots, flicks, dakuten): only centroid placement and rough chord direction.
// - Loop strokes (the reference self-intersects: ほ, む, す, ま…): same-sign winding, overall heading
//   and a symmetric closest-point distance.
import type { StrokeDiag, StrokeError, Vec2 } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { endpointTolerance, shapeTolerance } from "../core/config.ts";
import {
  angle, angleDeltaDeg, angleTo, averageDistance, centroid, closestPointOnSegment, cross, distance, isZeroApprox,
  length, lerp, limitLength, normalized, polylineLength, radToDeg, resample, segmentIntersection, sign, sub, translated,
} from "../core/geometry.ts";

export type Verdict = "ok" | "reversed" | "wrongStart" | "missingBend" | "direction" | "shape";

/** The check that decided the verdict (debug trace; several checks share a verdict). */
export type JudgeStage =
  | "empty" | "shortPlacement" | "shortLength" | "shortDirection" | "start" | "end"
  | "loopWinding" | "loopDirection" | "loopShape" | "corner" | "bulge" | "direction" | "shape";

/** Sample count for both polylines. */
export const SAMPLES = 24;
/** Finer resampling of the drawn stroke used to find where a trailing overshoot begins. */
export const CLIP_SAMPLES = 96;
/** A clipped overshoot tail may exceed its chord by at most this factor (a quarter circle is 1.11);
 *  a tail that doubles back is a hook or loop, never an overshoot. */
export const OVERSHOOT_MAX_TAIL_RATIO = 1.25;
/** Corner turn is measured between the chords i-CORNER_WINDOW→i and i→i+CORNER_WINDOW. */
export const CORNER_WINDOW = 2;
/** Candidate corners closer than this (fraction of stroke length) collapse into the sharper one. */
export const CORNER_MERGE_FRACTION = 0.1;
/** A corner is never required when a side is under this fraction of the stroke. */
export const MIN_SEGMENT_FRACTION = 0.08;
/** An early, short, gentle first corner is a brush entry lead-in and is not demanded. */
export const ENTRY_LEAD_MAX_FRACTION = 0.15;
export const ENTRY_LEAD_MAX_LEN_FACTOR = 2.0;
export const ENTRY_EXTRA_TURN_DEG = 25.0;
/** The learner's corner is searched this far (fraction of length) either side of the reference one. */
export const CUT_SEARCH_RANGE = 0.15;
export const CUT_SEARCH_STEP = 0.01;
/** Learner cuts keep at least this much stroke between them. */
export const CUT_MIN_GAP = 0.06;
/** References shorter than this are graded by centroid placement + whole-chord direction only. */
export const SHORT_STROKE_MAX_LEN = 0.18;
/** A short stroke's centroid may sit this far from the reference centroid (about a fingertip). */
export const SHORT_STROKE_PLACEMENT_TOL = 0.18;
/** A "short stroke" drawn longer than this is no small mark any more. */
export const SHORT_STROKE_MAX_USER_LEN = 0.45;
/** Below this chord length the direction of a short stroke says nothing. */
export const SHORT_STROKE_MIN_CHORD = 0.03;
/** A drawn loop must wind at least min(LOOP_MIN_WINDING_DEG, LOOP_WINDING_FRACTION × reference). */
export const LOOP_MIN_WINDING_DEG = 150.0;
export const LOOP_WINDING_FRACTION = 0.5;
/** A bowed reference demands at least this fraction of its bulge from the learner. */
export const BEND_MIN_RATIO = 0.4;

export type StrokeCorner = {
  fraction: number;
  /** Signed, positive = clockwise on screen (y down). */
  turnDeg: number;
  required: boolean;
  /** How far the corner sticks out from the chord joining its neighbouring corners. */
  depth: number;
};

/** Everything about a reference stroke the judge needs, computed once per character load. */
export type ReferenceAnalysis = {
  points: Vec2[];
  length: number;
  corners: StrokeCorner[];
  isLoop: boolean;
  loopWindingDeg: number;
  bulgeDepth: number;
  bulgeFraction: number;
  bulgeSide: number;
};

export type JudgeResult = {
  verdict: Verdict;
  /** Last check run: the failing one, or "shape" when every check passed. */
  stage: JudgeStage;
  meanDistance: number;
  startDistance: number;
  endDistance: number;
  endpointTolerance: number;
  shapeTolerance: number;
  /** Index into requiredCorners() of the bend the learner missed, else -1. */
  cornerIndex: number;
  /** Where along the reference (fraction) the missed bend or bow sits, for the hint ring; -1 if none. */
  bendFraction: number;
  bulgeRatio: number;
  overshootLength: number;
  turnErrorDeg: number;
  directionErrorDeg: number;
};

export const requiredCorners = (analysis: ReferenceAnalysis): StrokeCorner[] => analysis.corners.filter((c) => c.required);

/** Cut fractions: 0, every required corner, 1. */
export const cutsOf = (analysis: ReferenceAnalysis): number[] => [0, ...requiredCorners(analysis).map((c) => c.fraction), 1];

/** Point at `fraction` of the arc length of a uniformly resampled polyline. */
export function pointAt(samples: readonly Vec2[], fraction: number): Vec2 {
  const last = samples.length - 1;
  const position = Math.min(Math.max(fraction, 0), 1) * last;
  const index = Math.min(Math.floor(position), last - 1);
  return lerp(samples[index], samples[index + 1], position - index);
}

export function chordAngleDeg(samples: readonly Vec2[], from: number, to: number): number {
  return radToDeg(angle(sub(pointAt(samples, to), pointAt(samples, from))));
}

/** How far the samples between two fractions stray from the chord joining them:
 *  {depth, fraction of the deepest sample, side (sign of the chord cross product)}. With `side`
 *  given, only samples on that side count. */
export function chordDeviation(samples: readonly Vec2[], from: number, to: number, side = 0): { depth: number; fraction: number; side: number } {
  const result = { depth: 0, fraction: from, side: 0 };
  if (samples.length < 2) return result;
  const a = pointAt(samples, from);
  const b = pointAt(samples, to);
  const chord = sub(b, a);
  const last = samples.length - 1;
  const firstIndex = Math.ceil(from * last);
  const lastIndex = Math.floor(to * last);
  for (let i = firstIndex; i <= lastIndex; i++) {
    const signed = isZeroApprox(chord) ? distance(samples[i], a) : cross(normalized(chord), sub(samples[i], a));
    const sampleSide = sign(signed);
    if (side !== 0 && sampleSide !== sign(side)) continue;
    if (Math.abs(signed) > result.depth) {
      result.depth = Math.abs(signed);
      result.fraction = i / last;
      result.side = sampleSide;
    }
  }
  return result;
}

export function analyzeReference(reference: readonly Vec2[], config: Config): ReferenceAnalysis {
  const analysis: ReferenceAnalysis = {
    points: resample(reference, SAMPLES),
    length: polylineLength(reference),
    corners: [],
    isLoop: false,
    loopWindingDeg: 0,
    bulgeDepth: 0,
    bulgeFraction: 0,
    bulgeSide: 0,
  };
  if (analysis.points.length === 0 || analysis.length <= 0) return analysis;
  const pts = analysis.points;
  const candidates: StrokeCorner[] = [];
  for (let i = CORNER_WINDOW; i < SAMPLES - CORNER_WINDOW; i++) {
    const incoming = sub(pts[i], pts[i - CORNER_WINDOW]);
    const outgoing = sub(pts[i + CORNER_WINDOW], pts[i]);
    if (isZeroApprox(incoming) || isZeroApprox(outgoing)) continue;
    const turn = radToDeg(angleTo(incoming, outgoing));
    if (Math.abs(turn) < config.corner_min_turn_deg) continue;
    const fraction = i / (SAMPLES - 1);
    const lastCandidate = candidates[candidates.length - 1];
    if (lastCandidate && fraction - lastCandidate.fraction < CORNER_MERGE_FRACTION) {
      if (Math.abs(turn) > Math.abs(lastCandidate.turnDeg)) {
        candidates[candidates.length - 1] = { fraction, turnDeg: turn, required: false, depth: 0 };
      }
      continue;
    }
    candidates.push({ fraction, turnDeg: turn, required: false, depth: 0 });
  }
  // Required only when both sides are long enough to be a stroke part rather than a brush flick, and
  // the corner sticks out far enough from its neighbours' chord to change the character.
  const minSide = Math.max(config.min_segment_len, MIN_SEGMENT_FRACTION * analysis.length);
  for (let k = 0; k < candidates.length; k++) {
    const previous = k > 0 ? candidates[k - 1].fraction : 0;
    const next = k + 1 < candidates.length ? candidates[k + 1].fraction : 1;
    const leading = (candidates[k].fraction - previous) * analysis.length;
    const trailing = (next - candidates[k].fraction) * analysis.length;
    const isEntryLeadIn = k === 0 && candidates[k].fraction < ENTRY_LEAD_MAX_FRACTION
      && leading < ENTRY_LEAD_MAX_LEN_FACTOR * config.min_segment_len
      && Math.abs(candidates[k].turnDeg) < config.corner_min_turn_deg + ENTRY_EXTRA_TURN_DEG;
    candidates[k].depth = chordDeviation(pts, previous, next).depth;
    candidates[k].required = Math.min(leading, trailing) >= minSide && candidates[k].depth >= config.corner_min_depth && !isEntryLeadIn;
  }
  analysis.corners = candidates;
  const bulge = chordDeviation(pts, 0, 1);
  analysis.bulgeDepth = bulge.depth;
  analysis.bulgeFraction = bulge.fraction;
  analysis.bulgeSide = bulge.side;
  analysis.isLoop = selfIntersects(pts);
  if (analysis.isLoop) analysis.loopWindingDeg = signedMaxWindowWinding(pts);
  return analysis;
}

function emptyResult(): JudgeResult {
  return {
    verdict: "shape", stage: "empty", meanDistance: Infinity, startDistance: Infinity, endDistance: Infinity,
    endpointTolerance: 0, shapeTolerance: 0, cornerIndex: -1, bendFraction: -1, bulgeRatio: 1,
    overshootLength: 0, turnErrorDeg: 0, directionErrorDeg: 0,
  };
}

export function evaluate(reference: ReferenceAnalysis, userPoints: readonly Vec2[], config: Config): JudgeResult {
  const result = emptyResult();
  let user = resample(userPoints, SAMPLES);
  if (reference.points.length === 0 || reference.length <= 0 || user.length === 0 || polylineLength(userPoints) <= 0) {
    result.verdict = "shape";
    return result;
  }
  const ref = reference.points;
  const refFirst = ref[0];
  const refLast = ref[ref.length - 1];
  result.shapeTolerance = shapeTolerance(config, reference.length);
  result.endpointTolerance = endpointTolerance(config, reference.length);
  result.meanDistance = averageDistance(ref, user);
  result.startDistance = distance(refFirst, user[0]);
  result.endDistance = distance(refLast, user[user.length - 1]);

  // Short strokes: only where the mark sits and roughly which way it heads carry meaning.
  if (reference.length < SHORT_STROKE_MAX_LEN) {
    result.endpointTolerance = Math.max(result.endpointTolerance, SHORT_STROKE_PLACEMENT_TOL);
    result.startDistance = distance(centroid(user), centroid(ref));
    result.stage = "shortPlacement";
    if (result.startDistance > result.endpointTolerance) {
      result.verdict = "wrongStart";
      return result;
    }
    result.stage = "shortLength";
    if (polylineLength(user) > SHORT_STROKE_MAX_USER_LEN) {
      result.verdict = "shape";
      return result;
    }
    result.stage = "shortDirection";
    const refChord = sub(refLast, refFirst);
    const userChord = sub(user[user.length - 1], user[0]);
    if (length(refChord) >= SHORT_STROKE_MIN_CHORD && length(userChord) >= SHORT_STROKE_MIN_CHORD) {
      const error = Math.abs(angleDeltaDeg(radToDeg(angle(userChord)), radToDeg(angle(refChord))));
      result.directionErrorDeg = error;
      if (error > config.direction_tolerance_deg) {
        result.verdict = "direction";
        return result;
      }
    }
    result.verdict = "ok";
    return result;
  }

  // 1. Start. A reversed stroke lands on the reference swapped end to end (raw end point: clipping
  // must never turn a reversed stroke into a merely off one).
  const reversedFit = distance(refFirst, user[user.length - 1]) <= result.endpointTolerance
    && distance(refLast, user[0]) <= result.endpointTolerance;
  result.stage = "start";
  if (result.startDistance > result.endpointTolerance) {
    result.verdict = reversedFit ? "reversed" : "wrongStart";
    return result;
  }

  // 2. Overshoot, then the end point. Everything from here on judges the clipped stroke.
  const clipped = clipOvershoot(userPoints, reference, result, config);
  if (clipped.length !== userPoints.length || result.overshootLength > 0) user = resample(clipped, SAMPLES);
  result.endDistance = distance(refLast, user[user.length - 1]);
  result.stage = "end";
  if (result.endDistance > result.endpointTolerance) {
    result.verdict = "shape";
    return result;
  }
  // The start/end checks already allow a stroke to sit up to the endpoint tolerance off; the shape
  // check must not then refuse the same stroke for it.
  const offset = limitLength(sub(centroid(user), centroid(ref)), result.endpointTolerance);
  const aligned = translated(user, { x: -offset.x, y: -offset.y });

  // Loop strokes.
  if (reference.isLoop) {
    const userWinding = signedMaxWindowWinding(user);
    const neededWinding = Math.min(LOOP_MIN_WINDING_DEG, LOOP_WINDING_FRACTION * Math.abs(reference.loopWindingDeg));
    result.stage = "loopWinding";
    if (sign(userWinding) !== sign(reference.loopWindingDeg) || Math.abs(userWinding) < neededWinding) {
      const required = requiredCorners(reference);
      result.verdict = "missingBend";
      result.cornerIndex = required.length > 0 ? 0 : -1;
      result.bendFraction = required.length > 0 ? required[0].fraction : loopFraction(ref);
      result.turnErrorDeg = neededWinding - Math.abs(userWinding);
      return result;
    }
    const loopDirectionError = Math.abs(angleDeltaDeg(chordAngleDeg(user, 0, 1), chordAngleDeg(ref, 0, 1)));
    result.directionErrorDeg = loopDirectionError;
    result.stage = "loopDirection";
    if (loopDirectionError > config.direction_tolerance_deg) {
      result.verdict = "direction";
      return result;
    }
    result.meanDistance = symmetricMeanDistance(ref, aligned);
    result.stage = "loopShape";
    if (result.meanDistance > result.shapeTolerance) {
      result.verdict = "shape";
      return result;
    }
    result.verdict = "ok";
    return result;
  }

  // 3. Corners: line the learner's cuts up with the required reference corners, then compare turns.
  const required = requiredCorners(reference);
  const refCuts = cutsOf(reference);
  const refTurns = chordTurns(ref, refCuts);
  const userCuts = locateUserCuts(user, refCuts, refTurns);
  const userTurns = chordTurns(user, userCuts);
  result.stage = "corner";
  for (let k = 1; k < refCuts.length - 1; k++) {
    const error = Math.abs(angleDeltaDeg(userTurns[k - 1], refTurns[k - 1]));
    result.turnErrorDeg = Math.max(result.turnErrorDeg, error);
    if (error > config.turn_tolerance_deg) {
      result.verdict = "missingBend";
      result.cornerIndex = k - 1;
      result.bendFraction = required[k - 1].fraction;
      return result;
    }
  }

  // 4. Bulge: a bowed stroke with nothing to cut at must still be drawn bowed.
  if (required.length === 0 && reference.bulgeDepth >= config.bend_min_depth) {
    const userBulge = chordDeviation(user, 0, 1, reference.bulgeSide);
    result.bulgeRatio = userBulge.depth / reference.bulgeDepth;
    result.stage = "bulge";
    if (result.bulgeRatio < BEND_MIN_RATIO) {
      result.verdict = "missingBend";
      result.bendFraction = reference.bulgeFraction;
      return result;
    }
  }

  // 5. Direction of every segment.
  result.stage = "direction";
  for (let k = 0; k < refCuts.length - 1; k++) {
    const error = Math.abs(angleDeltaDeg(chordAngleDeg(user, userCuts[k], userCuts[k + 1]), chordAngleDeg(ref, refCuts[k], refCuts[k + 1])));
    result.directionErrorDeg = Math.max(result.directionErrorDeg, error);
    if (error > config.direction_tolerance_deg) {
      result.verdict = "direction";
      return result;
    }
  }

  // 6. Shape.
  result.meanDistance = averageDistance(ref, aligned);
  result.stage = "shape";
  if (result.meanDistance > result.shapeTolerance) {
    result.verdict = "shape";
    return result;
  }
  result.verdict = "ok";
  return result;
}

/** The drawn stroke without a harmless trailing overshoot: the part after the point of the trailing
 *  half closest to the reference end is dropped when it is short enough, runs nearly straight and
 *  keeps heading the way the reference ends. Records the clipped length in result.overshootLength. */
function clipOvershoot(userPoints: readonly Vec2[], reference: ReferenceAnalysis, result: JudgeResult, config: Config): Vec2[] {
  const allowed = Math.max(result.endpointTolerance, config.end_overshoot_scale * reference.length);
  if (allowed <= 0) return userPoints.slice();
  const fine = resample(userPoints, CLIP_SAMPLES);
  if (fine.length === 0) return userPoints.slice();
  const refPoints = reference.points;
  const refEnd = refPoints[refPoints.length - 1];
  let bestIndex = fine.length - 1;
  let bestDistance = distance(fine[fine.length - 1], refEnd);
  for (let i = Math.floor(fine.length / 2); i < fine.length - 1; i++) {
    const d = distance(fine[i], refEnd);
    if (d < bestDistance) {
      bestDistance = d;
      bestIndex = i;
    }
  }
  if (bestIndex === fine.length - 1) return userPoints.slice();
  const tail = fine.slice(bestIndex);
  const tailLength = polylineLength(tail);
  if (tailLength > allowed) return userPoints.slice();
  const tailChord = sub(tail[tail.length - 1], tail[0]);
  if (tailLength > OVERSHOOT_MAX_TAIL_RATIO * length(tailChord)) return userPoints.slice();
  const refFinal = sub(refEnd, refPoints[refPoints.length - 1 - CORNER_WINDOW]);
  if (!isZeroApprox(tailChord) && !isZeroApprox(refFinal)) {
    const deviation = Math.abs(angleDeltaDeg(radToDeg(angle(tailChord)), radToDeg(angle(refFinal))));
    if (deviation > config.direction_tolerance_deg) return userPoints.slice();
  }
  result.overshootLength = tailLength;
  return fine.slice(0, bestIndex + 1);
}

/** Fraction along a loop reference where the loop closes - the ring anchor when no corner is required. */
function loopFraction(samples: readonly Vec2[]): number {
  for (let i = 0; i < samples.length - 1; i++) {
    for (let j = i + 2; j < samples.length - 1; j++) {
      if (segmentIntersection(samples[i], samples[i + 1], samples[j], samples[j + 1]) !== null) {
        return (i + j + 1) / (2 * (samples.length - 1));
      }
    }
  }
  return 0.5;
}

/** Signed turn (degrees) at every inner cut, between the chord arriving at it and the chord leaving it. */
function chordTurns(samples: readonly Vec2[], cuts: readonly number[]): number[] {
  const turns: number[] = [];
  for (let k = 1; k < cuts.length - 1; k++) {
    turns.push(angleDeltaDeg(chordAngleDeg(samples, cuts[k], cuts[k + 1]), chordAngleDeg(samples, cuts[k - 1], cuts[k])));
  }
  return turns;
}

/** For every inner reference cut, the fraction of the drawn stroke within CUT_SEARCH_RANGE of it whose
 *  chord turn comes closest to the reference turn - a bend drawn a bit early or late still lines up,
 *  while a stroke with no bend turns ~0° everywhere and matches nowhere. Greedy left to right. */
function locateUserCuts(user: readonly Vec2[], refCuts: readonly number[], refTurns: readonly number[]): number[] {
  const userCuts = [0];
  for (let k = 1; k < refCuts.length - 1; k++) {
    const target = refCuts[k];
    const remainingCuts = refCuts.length - 2 - k;
    const low = Math.max(userCuts[userCuts.length - 1] + CUT_MIN_GAP, target - CUT_SEARCH_RANGE);
    const high = Math.min(1 - CUT_MIN_GAP * (remainingCuts + 1), target + CUT_SEARCH_RANGE);
    const nextAnchor = refCuts[k + 1];
    const clampTo = (v: number): number => Math.min(Math.max(v, low), high);
    let bestFraction = clampTo(target);
    let bestError = Infinity;
    for (let candidate = low; candidate <= high + 0.0001; candidate += CUT_SEARCH_STEP) {
      const clamped = clampTo(candidate);
      const turn = angleDeltaDeg(chordAngleDeg(user, clamped, nextAnchor), chordAngleDeg(user, userCuts[userCuts.length - 1], clamped));
      const error = Math.abs(angleDeltaDeg(turn, refTurns[k - 1]));
      if (error < bestError) {
        bestError = error;
        bestFraction = clamped;
      }
    }
    userCuts.push(bestFraction);
  }
  userCuts.push(1);
  return userCuts;
}

/** Any two non-adjacent segments of the polyline cross - the mark of a loop stroke. */
export function selfIntersects(samples: readonly Vec2[]): boolean {
  for (let i = 0; i < samples.length - 1; i++) {
    for (let j = i + 2; j < samples.length - 1; j++) {
      if (segmentIntersection(samples[i], samples[i + 1], samples[j], samples[j + 1]) !== null) return true;
    }
  }
  return false;
}

/** Signed turn summed over the contiguous sample window with the largest magnitude. Unlike the total
 *  winding it survives opposite-sign bends elsewhere in the stroke. */
export function signedMaxWindowWinding(samples: readonly Vec2[]): number {
  const turns: number[] = [];
  for (let i = 1; i < samples.length - 1; i++) {
    const incoming = sub(samples[i], samples[i - 1]);
    const outgoing = sub(samples[i + 1], samples[i]);
    turns.push(isZeroApprox(incoming) || isZeroApprox(outgoing) ? 0 : radToDeg(angleTo(incoming, outgoing)));
  }
  let best = 0;
  for (let start = 0; start < turns.length; start++) {
    let window = 0;
    for (let stop = start; stop < turns.length; stop++) {
      window += turns[stop];
      if (Math.abs(window) > Math.abs(best)) best = window;
    }
  }
  return best;
}

function meanClosestPointDistance(from: readonly Vec2[], to: readonly Vec2[]): number {
  if (from.length === 0 || to.length < 2) return Infinity;
  let total = 0;
  for (const p of from) {
    let best = Infinity;
    for (let j = 0; j < to.length - 1; j++) best = Math.min(best, distance(p, closestPointOnSegment(p, to[j], to[j + 1])));
    total += best;
  }
  return total / from.length;
}

/** Mean closest-point distance measured both ways and averaged: forgives the arc-length misalignment
 *  of a proportionally different loop, still grows when either line strays. */
export function symmetricMeanDistance(a: readonly Vec2[], b: readonly Vec2[]): number {
  return (meanClosestPointDistance(a, b) + meanClosestPointDistance(b, a)) / 2;
}

/** The verdict as a StrokeError list (empty when accepted). */
export function errorsOf(verdict: Verdict): StrokeError[] {
  return verdict === "ok" ? [] : [verdict];
}

/** Continuous diagnostics for logs, hint placement and alignment costs. */
export function diagOf(result: JudgeResult): StrokeDiag {
  return {
    meanDistance: result.meanDistance,
    startDistance: result.startDistance,
    endDistance: result.endDistance,
    turnErrorDeg: result.turnErrorDeg,
    directionErrorDeg: result.directionErrorDeg,
    bendFraction: result.bendFraction >= 0 ? result.bendFraction : null,
    overshoot: result.overshootLength,
  };
}

/** Every measured value next to the tolerance it is checked against, with the margin (tolerance −
 *  value for upper limits, value − minimum for lower ones: negative = failed). Values a check never
 *  reached keep their defaults; `stage` says how far the judge got. For the debug trace. */
export function judgeTrace(reference: ReferenceAnalysis, result: JudgeResult, config: Config, drawnLength: number): Record<string, number | string | null> {
  const strokeClass = reference.length < SHORT_STROKE_MAX_LEN ? "short" : reference.isLoop ? "loop" : "normal";
  const finite = (v: number): number | null => (Number.isFinite(v) ? v : null);
  const margin = (limit: number, value: number): number | null => finite(limit - value);
  const required = requiredCorners(reference).length;
  const bulgeChecked = strokeClass === "normal" && required === 0 && reference.bulgeDepth >= config.bend_min_depth;
  return {
    verdict: result.verdict,
    stage: result.stage,
    class: strokeClass,
    refLength: reference.length,
    drawnLength,
    startDist: finite(result.startDistance),
    endDist: finite(result.endDistance),
    endpointTol: result.endpointTolerance,
    startMargin: margin(result.endpointTolerance, result.startDistance),
    endMargin: margin(result.endpointTolerance, result.endDistance),
    overshoot: result.overshootLength,
    requiredCorners: required,
    turnErrDeg: result.turnErrorDeg,
    turnMargin: margin(strokeClass === "loop" ? 0 : config.turn_tolerance_deg, result.turnErrorDeg),
    cornerIndex: result.cornerIndex,
    bendFraction: result.bendFraction >= 0 ? result.bendFraction : null,
    bulgeRatio: bulgeChecked ? result.bulgeRatio : null,
    bulgeMargin: bulgeChecked ? result.bulgeRatio - BEND_MIN_RATIO : null,
    dirErrDeg: result.directionErrorDeg,
    dirMargin: config.direction_tolerance_deg - result.directionErrorDeg,
    meanDist: finite(result.meanDistance),
    shapeTol: result.shapeTolerance,
    shapeMargin: margin(result.shapeTolerance, result.meanDistance),
  };
}

export function describe(result: JudgeResult): string {
  const f = (v: number, d = 3): string => (Number.isFinite(v) ? v.toFixed(d) : "inf");
  return `${result.verdict} mean=${f(result.meanDistance)}/${f(result.shapeTolerance)} start=${f(result.startDistance)} end=${f(result.endDistance)}/${f(result.endpointTolerance)} turn_err=${f(result.turnErrorDeg, 0)} dir_err=${f(result.directionErrorDeg, 0)} corner=${result.cornerIndex} bend=${f(result.bendFraction, 2)} bulge=${f(result.bulgeRatio, 2)} overshoot=${f(result.overshootLength)}`;
}
