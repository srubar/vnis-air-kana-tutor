// Build-time cleanup of raw KanjiVG stroke polylines.
//
// The raw strokes are skeletons of brush-style (schoolbook) glyphs, so every stroke carries the brush
// entry "head" and the closing "press" of the outline, plus wobble. On a teaching guide those read as
// a hook at the start of a plain horizontal, a wavy line and a wrong direction arrow. This pass:
//   1. simplifies the polyline (Ramer–Douglas–Peucker) so noise becomes straight runs,
//   2. trims the short, gently turning entry head and closing press, plus the entry serif that turns
//      sharply but is far too short to be a limb (real hooks are long and/or sit at the end, so they
//      never match and are kept),
//   3. rounds the gentle bends of curves with corner-preserving Chaikin smoothing so simplified curves
//      do not look faceted, while sharp corners and hooks stay sharp.
// Everything works in unit-square coordinates (0..1, y down).
import type { Vec2 } from "../core/types.ts";
import { angleTo, distance, isEqualApprox, isZeroApprox, lerp, lengthSquared, dot, sub, add, scale, pointSegmentDistance, polylineLength, radToDeg } from "../core/geometry.ts";

/** Points closer than this to the simplified chord are dropped (the fine pass keeps the head as its
 *  own vertex so it can be recognised; the coarse pass removes the wobble). */
export const RDP_FINE_EPSILON = 0.006;
export const RDP_EPSILON = 0.012;
/** Strokes shorter than this are dots: their whole shape is the "head". */
export const DOT_MAX_LENGTH = 0.12;
/** Entry head: total length of the trimmed zone, turn of the zone's chord into the body that follows. */
export const HEAD_MAX_LENGTH = 0.09;
export const HEAD_MIN_TURN_DEG = 10;
export const HEAD_MAX_TURN_DEG = 70;
/** Closing press at the end of horizontals / verticals. Presses turn ≤ 45°; a rounded up-tick turns
 *  ~55°, so it stays a hook. */
export const TAIL_MAX_LENGTH = 0.1;
export const TAIL_MIN_TURN_DEG = 10;
export const TAIL_MAX_TURN_DEG = 50;
export const TRIM_REST_FACTOR = 2;
/** A leading zone this short, with this much stroke behind it, is a brush entry serif and goes even
 *  though it turns sharper than HEAD_MAX_TURN_DEG. Heads only — a stroke may still end in a hook. */
export const HEAD_SHARP_MAX_LENGTH = 0.07;
export const HEAD_SHARP_REST_FACTOR = 3;
/** A head / press zone spans at most this many polyline segments. */
export const TRIM_MAX_SEGMENTS = 3;
/** Bends turning at least this much are real corners and are never rounded. The first and last bend
 *  use the lower END_SHARP_TURN_DEG: a short end segment turning that much is a hook the matcher
 *  demands from corner_min_turn_deg (55°) up, so it must stay a sharp vertex. */
export const SHARP_TURN_DEG = 60;
export const END_SHARP_TURN_DEG = 45;
export const SMOOTHING_ITERATIONS = 2;

/** Counters the build prints so a threshold change is visible. */
export class CleanupStats {
  strokes = 0;
  dots = 0;
  headsTrimmed = 0;
  tailsTrimmed = 0;
  verticesIn = 0;
  verticesOut = 0;

  describe(): string {
    return `${this.strokes} strokes (${this.dots} dots): ${this.headsTrimmed} heads and ${this.tailsTrimmed} tails trimmed, ${this.verticesIn} -> ${this.verticesOut} vertices`;
  }
}

/** Full pipeline for one stroke. Degenerate input (< 2 points) is returned as is. */
export function clean(stroke: readonly Vec2[], stats?: CleanupStats): Vec2[] {
  if (stats) {
    stats.strokes++;
    stats.verticesIn += stroke.length;
  }
  if (stroke.length < 2) {
    if (stats) stats.verticesOut += stroke.length;
    return stroke.slice();
  }
  let points = simplify(stroke, RDP_FINE_EPSILON);
  if (polylineLength(points) < DOT_MAX_LENGTH) {
    points = simplify(points, RDP_EPSILON);
    if (stats) {
      stats.dots++;
      stats.verticesOut += points.length;
    }
    return points;
  }
  let trimmed = trimHead(points, HEAD_MAX_LENGTH, HEAD_MIN_TURN_DEG, HEAD_MAX_TURN_DEG, HEAD_SHARP_MAX_LENGTH, HEAD_SHARP_REST_FACTOR);
  if (stats && !samePoint(trimmed[0], points[0])) stats.headsTrimmed++;
  points = trimmed;
  trimmed = trimTail(points, TAIL_MAX_LENGTH, TAIL_MIN_TURN_DEG, TAIL_MAX_TURN_DEG);
  if (stats && !samePoint(trimmed[trimmed.length - 1], points[points.length - 1])) stats.tailsTrimmed++;
  points = simplify(trimmed, RDP_EPSILON);
  points = smooth(points, SMOOTHING_ITERATIONS, SHARP_TURN_DEG, END_SHARP_TURN_DEG);
  if (stats) stats.verticesOut += points.length;
  return points;
}

const samePoint = (a: Vec2, b: Vec2): boolean => a.x === b.x && a.y === b.y;

/** Ramer–Douglas–Peucker: keeps the endpoints and every vertex farther than `epsilon` from the chord
 *  of its section. */
export function simplify(points: readonly Vec2[], epsilon: number): Vec2[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [from, to] = stack.pop()!;
    let farthest = -1;
    let farthestDistance = epsilon;
    for (let i = from + 1; i < to; i++) {
      const d = pointSegmentDistance(points[i], points[from], points[to]);
      if (d > farthestDistance) {
        farthestDistance = d;
        farthest = i;
      }
    }
    if (farthest >= 0) {
      keep[farthest] = 1;
      stack.push([from, farthest], [farthest, to]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Removes a short entry head: the leading zone of up to TRIM_MAX_SEGMENTS short segments
 *  (≤ maxLength in total) whose chord turns gently into the stroke body that follows. The zone is
 *  judged as a whole, largest first: a zone turning ≥ maxTurnDeg is a hook and nothing is trimmed —
 *  unless it is at most `sharpMaxLength` long with `sharpRestFactor` times that much body behind it,
 *  which no limb ever is, so it is a brush entry serif and goes. A zone turning < minTurnDeg is
 *  collinear noise (left to RDP) and the next smaller zone is tried. The old start is projected onto
 *  the line of the body segment when it lies before that segment's start, so the stroke keeps its
 *  extent. */
export function trimHead(points: readonly Vec2[], maxLength: number, minTurnDeg: number, maxTurnDeg: number,
  sharpMaxLength = 0, sharpRestFactor = 0): Vec2[] {
  let zoneEnd = 0;
  let zoneLength = 0;
  while (zoneEnd < TRIM_MAX_SEGMENTS && zoneEnd + 2 < points.length) {
    const nextLength = zoneLength + distance(points[zoneEnd], points[zoneEnd + 1]);
    if (nextLength > maxLength) break;
    zoneLength = nextLength;
    zoneEnd++;
  }
  while (zoneEnd >= 1) {
    const chord = sub(points[zoneEnd], points[0]);
    const body = sub(points[zoneEnd + 1], points[zoneEnd]);
    const turn = isZeroApprox(chord) ? 0 : Math.abs(radToDeg(angleTo(chord, body)));
    const rest = polylineLength(points.slice(zoneEnd));
    const sharp = turn >= maxTurnDeg;
    if (sharp && (zoneLength > sharpMaxLength || rest < sharpRestFactor * zoneLength)) return points.slice();
    if (sharp || (turn >= minTurnDeg && rest >= TRIM_REST_FACTOR * zoneLength)) {
      const result = points.slice(zoneEnd);
      result[0] = projectBefore(points[0], points[zoneEnd], points[zoneEnd + 1]);
      return result;
    }
    zoneLength -= distance(points[zoneEnd - 1], points[zoneEnd]);
    zoneEnd--;
  }
  return points.slice();
}

/** Mirror of trimHead for the closing press. The sharp-serif escape is deliberately left off: a
 *  stroke is allowed to end in a hook. */
export function trimTail(points: readonly Vec2[], maxLength: number, minTurnDeg: number, maxTurnDeg: number): Vec2[] {
  const reversed = points.slice().reverse();
  return trimHead(reversed, maxLength, minTurnDeg, maxTurnDeg).reverse();
}

/** Chaikin corner cutting that leaves vertices turning at least `sharpTurnDeg` in place
 *  (`endSharpTurnDeg` for the first and last bend, where a hook sits). */
export function smooth(points: readonly Vec2[], iterations: number, sharpTurnDeg: number, endSharpTurnDeg = sharpTurnDeg): Vec2[] {
  let current = points.slice();
  for (let iteration = 0; iteration < iterations; iteration++) {
    if (current.length < 3) return current;
    const next: Vec2[] = [current[0]];
    for (let i = 1; i < current.length - 1; i++) {
      const threshold = i === 1 || i === current.length - 2 ? endSharpTurnDeg : sharpTurnDeg;
      if (turnDeg(current[i - 1], current[i], current[i + 1]) >= threshold) {
        next.push(current[i]);
      } else {
        next.push(lerp(current[i - 1], current[i], 0.75));
        next.push(lerp(current[i], current[i + 1], 0.25));
      }
    }
    next.push(current[current.length - 1]);
    current = dedupe(next);
  }
  return current;
}

/** Unsigned change of direction (degrees) at b when travelling a -> b -> c. */
export function turnDeg(a: Vec2, b: Vec2, c: Vec2): number {
  const incoming = sub(b, a);
  const outgoing = sub(c, b);
  if (isZeroApprox(incoming) || isZeroApprox(outgoing)) return 0;
  return Math.abs(radToDeg(angleTo(incoming, outgoing)));
}

/** Projection of p onto the line a -> b when it falls before a (so the trimmed stroke still reaches
 *  as far as the head did); otherwise a. */
function projectBefore(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = sub(b, a);
  const l2 = lengthSquared(ab);
  if (l2 <= 0) return a;
  const t = dot(sub(p, a), ab) / l2;
  return t >= 0 ? a : add(a, scale(ab, t));
}

function dedupe(points: readonly Vec2[]): Vec2[] {
  const result: Vec2[] = [];
  for (const p of points) {
    if (result.length === 0 || !isEqualApprox(result[result.length - 1], p)) result.push(p);
  }
  return result;
}
