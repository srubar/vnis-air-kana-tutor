// Synthetic "wrong" and "sloppy but right" drawings derived from reference strokes. The
// stroke-level part is shared by the matcher
// tests and scripts/sweep.ts so a threshold change is judged on the same attacks everywhere. The
// extensions add noise, affine distortion, timing and character-level errors for free mode.
// All functions are pure; randomness comes from a seeded Rng.
import type { Point, Vec2 } from "../core/types.ts";
import type { Rng } from "../core/rng.ts";
import { add, angleTo, centroid, dot, isZeroApprox, normalized, polylineLength, radToDeg, resample, scale, segmentIntersection, sub } from "../core/geometry.ts";
import { CORNER_WINDOW, SAMPLES } from "./judge.ts";

// ── Stroke-level variants ─────────────────────────────────────

export const shifted = (points: readonly Vec2[], offset: Vec2): Vec2[] => points.map((p) => add(p, offset));

export const reversed = (points: readonly Vec2[]): Vec2[] => points.slice().reverse();

/** Start and end only: the stroke drawn as a ruler line. */
export const straightChord = (points: readonly Vec2[]): Vec2[] => [points[0], points[points.length - 1]];

/** The stroke up to `fraction`, then carried straight on in the incoming direction for the rest of its
 *  length — the bend at `fraction` is skipped (a "<" drawn as "|"). */
export function cornerRemoved(points: readonly Vec2[], fraction: number): Vec2[] {
  const samples = resample(points, SAMPLES);
  const last = samples.length - 1;
  const cornerIndex = Math.min(Math.max(Math.round(fraction * last), 2), last - 1);
  const result = samples.slice(0, cornerIndex + 1);
  const direction = normalized(sub(samples[cornerIndex], samples[Math.max(cornerIndex - 2, 0)]));
  const remaining = polylineLength(samples.slice(cornerIndex));
  result.push(add(samples[cornerIndex], scale(direction, remaining)));
  return result;
}

/** The stroke truncated at `fraction`: the hook or tail after it is not drawn at all. */
export function hookRemoved(points: readonly Vec2[], fraction: number): Vec2[] {
  const samples = resample(points, SAMPLES);
  const last = samples.length - 1;
  const cornerIndex = Math.min(Math.max(Math.round(fraction * last), 1), last);
  return samples.slice(0, cornerIndex + 1);
}

/** The stroke with its final direction carried on so the total length becomes `factor` × the original. */
export function overshoot(points: readonly Vec2[], factor: number): Vec2[] {
  const samples = resample(points, SAMPLES);
  const direction = normalized(sub(samples[samples.length - 1], samples[samples.length - 1 - CORNER_WINDOW]));
  const extra = (factor - 1) * polylineLength(samples);
  return [...samples, add(samples[samples.length - 1], scale(direction, extra))];
}

/** The stroke with its sharpest hairpin cut out: the samples within `span` of it are dropped. */
export function retraceRemoved(points: readonly Vec2[], span = 0.1, minTurnDeg = 120): Vec2[] {
  const samples = resample(points, SAMPLES);
  const last = samples.length - 1;
  let sharpest = -1;
  let sharpestTurn = minTurnDeg;
  for (let i = 1; i < last; i++) {
    const incoming = sub(samples[i], samples[i - 1]);
    const outgoing = sub(samples[i + 1], samples[i]);
    if (isZeroApprox(incoming) || isZeroApprox(outgoing)) continue;
    const turn = Math.abs(radToDeg(angleTo(incoming, outgoing)));
    if (turn >= sharpestTurn) {
      sharpestTurn = turn;
      sharpest = i;
    }
  }
  if (sharpest < 0) return samples;
  return samples.filter((_, i) => Math.abs((i - sharpest) / last) > span || i === 0 || i === last);
}

/** Mirror across the start→end chord: same endpoints, the bow or loop on the other side. */
export function mirroredAcrossChord(points: readonly Vec2[]): Vec2[] {
  const origin = points[0];
  const direction = normalized(sub(points[points.length - 1], points[0]));
  return points.map((p) => {
    const relative = sub(p, origin);
    const along = dot(relative, direction);
    const perpendicular = sub(relative, scale(direction, along));
    return sub(add(origin, scale(direction, along)), perpendicular);
  });
}

/** Index range [first, last] of the points spanning the stroke's loop, or null without one. */
export function loopRegion(points: readonly Vec2[]): [number, number] | null {
  for (let i = 0; i < points.length - 1; i++) {
    for (let j = i + 2; j < points.length - 1; j++) {
      if (segmentIntersection(points[i], points[i + 1], points[j], points[j + 1]) !== null) return [i, j + 1];
    }
  }
  return null;
}

/** The same stroke with its loop scaled about the loop's centroid. Without a loop: unchanged. */
export function loopResized(points: readonly Vec2[], factor: number): Vec2[] {
  const region = loopRegion(points);
  if (!region) return points.slice();
  const loopCentroid = centroid(points.slice(region[0], region[1] + 1));
  return points.map((p, i) => (i >= region[0] && i <= region[1] ? add(loopCentroid, scale(sub(p, loopCentroid), factor)) : p));
}

/** The same stroke with the loop's points dropped — a bend where the loop should be. */
export function loopRemoved(points: readonly Vec2[]): Vec2[] {
  const region = loopRegion(points);
  if (!region) return points.slice();
  return points.filter((_, i) => i <= region[0] || i >= region[1]);
}

export function smoothed(points: readonly Vec2[], passes: number): Vec2[] {
  let result = points.slice();
  for (let pass = 0; pass < passes; pass++) {
    const next = [result[0]];
    for (let i = 1; i < result.length - 1; i++) {
      next.push(scale(add(add(result[i - 1], result[i]), result[i + 1]), 1 / 3));
    }
    next.push(result[result.length - 1]);
    result = next;
  }
  return result;
}

// ── Extensions: noise, distortion, timing ────────────────────────────────────

/** Gaussian noise of `sigma` on every point of the stroke resampled to `samples` points. */
export function noisy(points: readonly Vec2[], sigma: number, rng: Rng, samples = 32): Vec2[] {
  return resample(points, samples).map((p) => ({ x: p.x + rng.gaussian() * sigma, y: p.y + rng.gaussian() * sigma }));
}

export type Affine = { rotateDeg?: number; shear?: number; scaleX?: number; scaleY?: number; dx?: number; dy?: number };

/** Affine distortion about `pivot` (rotation, horizontal shear, scale, then translation). */
export function affine(points: readonly Vec2[], t: Affine, pivot: Vec2): Vec2[] {
  const r = ((t.rotateDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return points.map((p) => {
    let x = (p.x - pivot.x) * (t.scaleX ?? 1);
    let y = (p.y - pivot.y) * (t.scaleY ?? 1);
    x += (t.shear ?? 0) * y;
    return { x: pivot.x + x * cos - y * sin + (t.dx ?? 0), y: pivot.y + x * sin + y * cos + (t.dy ?? 0) };
  });
}

/** Random mild affine distortion of a whole character, like a learner's sloppy but correct drawing. */
export function randomAffine(rng: Rng, strength = 1): Affine {
  return {
    rotateDeg: rng.gaussian() * 4 * strength,
    shear: rng.gaussian() * 0.05 * strength,
    scaleX: 1 + rng.gaussian() * 0.06 * strength,
    scaleY: 1 + rng.gaussian() * 0.06 * strength,
    dx: rng.gaussian() * 0.025 * strength,
    dy: rng.gaussian() * 0.025 * strength,
  };
}

/** Adds timestamps: the stroke drawn over `durationMs` at constant speed with `jitterMs` per-sample
 *  timing noise (timestamps stay increasing). */
export function withTiming(points: readonly Vec2[], startMs: number, durationMs: number, rng: Rng, jitterMs = 0): Point[] {
  const n = points.length;
  let previous = -Infinity;
  return points.map((p, i) => {
    const base = startMs + (n > 1 ? (durationMs * i) / (n - 1) : 0);
    const t = Math.max(previous + 0.1, base + (jitterMs ? rng.gaussian() * jitterMs : 0));
    previous = t;
    return { x: p.x, y: p.y, t };
  });
}

// ── Character-level errors (free mode) ─────────────────────────────────

export type Drawing = Vec2[][];

export function swapStrokes(strokes: Drawing, i: number, j: number): Drawing {
  const result = strokes.slice();
  [result[i], result[j]] = [result[j], result[i]];
  return result;
}

export const reverseStroke = (strokes: Drawing, i: number): Drawing => strokes.map((s, k) => (k === i ? reversed(s) : s));

export const dropStroke = (strokes: Drawing, i: number): Drawing => strokes.filter((_, k) => k !== i);

/** Strokes i and i+1 drawn without lifting the pen: one stroke through both, joined by a straight move. */
export function mergeStrokes(strokes: Drawing, i: number): Drawing {
  if (i + 1 >= strokes.length) return strokes.slice();
  const merged = [...strokes[i], ...strokes[i + 1]];
  return [...strokes.slice(0, i), merged, ...strokes.slice(i + 2)];
}

/** Stroke i drawn as two strokes, lifted at `fraction` of its length. */
export function splitStroke(strokes: Drawing, i: number, fraction = 0.5, samples = 32): Drawing {
  const dense = resample(strokes[i], samples);
  const cut = Math.min(Math.max(Math.round(fraction * (samples - 1)), 1), samples - 2);
  return [...strokes.slice(0, i), dense.slice(0, cut + 1), dense.slice(cut), ...strokes.slice(i + 1)];
}

/** A sloppy but correct drawing of a whole character: one mild affine distortion for the character,
 *  a small offset per stroke, and point noise. `strength` scales everything. */
export function sloppyCharacter(strokes: readonly Vec2[][], rng: Rng, strength = 1, noiseSigma = 0.006): Drawing {
  const pivot = centroid(strokes.flat());
  const t = randomAffine(rng, strength);
  return strokes.map((stroke) => {
    const offset = { x: rng.gaussian() * 0.012 * strength, y: rng.gaussian() * 0.012 * strength };
    return noisy(shifted(affine(stroke, t, pivot), offset), noiseSigma * strength, rng);
  });
}
