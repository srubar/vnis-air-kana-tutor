// Plain 2D geometry on {x, y} points. Shared by the matcher, the
// stroke cleanup and the synthetic variants.
import type { Vec2 } from "./types.ts";

/** Tolerance for approximate comparisons. */
export const EPSILON = 0.00001;
const RAD_TO_DEG = 180 / Math.PI;

export const vec = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const length = (a: Vec2): number => Math.hypot(a.x, a.y);
export const lengthSquared = (a: Vec2): number => a.x * a.x + a.y * a.y;
export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const isZeroApprox = (a: Vec2): boolean => Math.abs(a.x) < EPSILON && Math.abs(a.y) < EPSILON;
export const isEqualApprox = (a: Vec2, b: Vec2): boolean => numbersEqualApprox(a.x, b.x) && numbersEqualApprox(a.y, b.y);

export function numbersEqualApprox(a: number, b: number): boolean {
  if (a === b) return true;
  const tolerance = Math.max(EPSILON * Math.abs(a), EPSILON);
  return Math.abs(a - b) < tolerance;
}

export function normalized(a: Vec2): Vec2 {
  const l = length(a);
  return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}

/** Vector shortened to at most `max` length. */
export function limitLength(a: Vec2, max: number): Vec2 {
  const l = length(a);
  return l > 0 && l > max ? scale(a, max / l) : a;
}

/** Angle of the vector in radians (atan2). */
export const angle = (a: Vec2): number => Math.atan2(a.y, a.x);
/** Signed angle from a to b in radians; positive = clockwise on screen (y down). */
export const angleTo = (a: Vec2, b: Vec2): number => Math.atan2(cross(a, b), dot(a, b));
export const radToDeg = (r: number): number => r * RAD_TO_DEG;
export const clamp = (v: number, min: number, max: number): number => Math.min(Math.max(v, min), max);
export const sign = (v: number): number => (v > 0 ? 1 : v < 0 ? -1 : 0);

/** Value wrapped into [min, max). */
export function wrap(value: number, min: number, max: number): number {
  const range = max - min;
  if (range === 0) return min;
  let result = value - range * Math.floor((value - min) / range);
  if (result >= max) result -= range;
  return result;
}

/** Signed difference a - b in degrees wrapped to [-180, 180). */
export const angleDeltaDeg = (a: number, b: number): number => wrap(a - b, -180, 180);

export function polylineLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) total += distance(points[i], points[i + 1]);
  return total;
}

/** Resamples a polyline to exactly `samples` points spaced uniformly along its arc length.
 *  Empty for degenerate input (< 2 points); a zero-length line gives `samples` copies of its point. */
export function resample(points: readonly Vec2[], samples: number): Vec2[] {
  const result: Vec2[] = [];
  if (points.length < 2) return result;
  const total = polylineLength(points);
  if (total <= 0) {
    for (let i = 0; i < samples; i++) result.push({ x: points[0].x, y: points[0].y });
    return result;
  }
  const step = total / (samples - 1);
  let accumulated = 0;
  let segIndex = 0;
  let segStart = points[0];
  let segEnd = points[1];
  let segLength = distance(segStart, segEnd);
  for (let i = 0; i < samples; i++) {
    const target = i * step;
    while (accumulated + segLength < target && segIndex < points.length - 2) {
      accumulated += segLength;
      segIndex++;
      segStart = points[segIndex];
      segEnd = points[segIndex + 1];
      segLength = distance(segStart, segEnd);
    }
    const t = segLength > 0 ? (target - accumulated) / segLength : 0;
    result.push(lerp(segStart, segEnd, clamp(t, 0, 1)));
  }
  return result;
}

/** Mean distance between corresponding points of two equally sampled lines (Infinity when empty). */
export function averageDistance(a: readonly Vec2[], b: readonly Vec2[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return Infinity;
  let total = 0;
  for (let i = 0; i < n; i++) total += distance(a[i], b[i]);
  return total / n;
}

export function centroid(points: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p.x;
    y += p.y;
  }
  return { x: x / points.length, y: y / points.length };
}

export function translated(points: readonly Vec2[], offset: Vec2): Vec2[] {
  if (isZeroApprox(offset)) return points.slice();
  return points.map((p) => add(p, offset));
}

export function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  return distance(p, closestPointOnSegment(p, a, b));
}

export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = sub(b, a);
  const l2 = lengthSquared(ab);
  if (l2 <= 0) return a;
  const t = clamp(dot(sub(p, a), ab) / l2, 0, 1);
  return add(a, scale(ab, t));
}

/** The crossing point or null.
 *  Parallel / collinear segments never intersect. */
export function segmentIntersection(fromA: Vec2, toA: Vec2, fromB: Vec2, toB: Vec2): Vec2 | null {
  const B = sub(toA, fromA);
  let C = sub(fromB, fromA);
  let D = sub(toB, fromA);
  const abLength = dot(B, B);
  if (abLength <= 0) return null;
  const bn = scale(B, 1 / abLength);
  C = { x: C.x * bn.x + C.y * bn.y, y: C.y * bn.x - C.x * bn.y };
  D = { x: D.x * bn.x + D.y * bn.y, y: D.y * bn.x - D.x * bn.y };
  if ((C.y < -EPSILON && D.y < -EPSILON) || (C.y > EPSILON && D.y > EPSILON)) return null;
  if (numbersEqualApprox(C.y, D.y)) return null;
  const abPos = D.x + ((C.x - D.x) * D.y) / (D.y - C.y);
  if (abPos < 0 || abPos > 1) return null;
  return add(fromA, scale(B, abPos));
}

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export function boundingBox(strokes: readonly (readonly Vec2[])[]): Box {
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const stroke of strokes) {
    for (const p of stroke) {
      box.minX = Math.min(box.minX, p.x);
      box.minY = Math.min(box.minY, p.y);
      box.maxX = Math.max(box.maxX, p.x);
      box.maxY = Math.max(box.maxY, p.y);
    }
  }
  return box;
}

export const toVec2 = (points: readonly Vec2[]): Vec2[] => points.map((p) => ({ x: p.x, y: p.y }));
