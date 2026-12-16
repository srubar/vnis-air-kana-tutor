// The build-time pass that turns brush-style
// strokes into plain teaching strokes. Synthetic strokes in unit-square coordinates.
import { describe, expect, it } from "vitest";
import type { Vec2 } from "../../src/core/types.ts";
import { cross, normalized, sub } from "../../src/core/geometry.ts";
import { clean, CleanupStats, simplify, turnDeg } from "../../src/data/cleanup.ts";

const v = (x: number, y: number): Vec2 => ({ x, y });
const rotated = (p: Vec2, deg: number): Vec2 => {
  const r = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(r) - p.y * Math.sin(r), y: p.x * Math.sin(r) + p.y * Math.cos(r) };
};
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });

function collinear(points: Vec2[], tolerance = 0.002): boolean {
  if (points.length < 3) return true;
  const direction = normalized(sub(points[points.length - 1], points[0]));
  return points.every((p) => Math.abs(cross(direction, sub(p, points[0]))) <= tolerance);
}

const maxTurn = (points: Vec2[]): number => {
  let m = 0;
  for (let i = 1; i < points.length - 1; i++) m = Math.max(m, turnDeg(points[i - 1], points[i], points[i + 1]));
  return m;
};

const near = (a: Vec2, b: Vec2, tol: number): void => {
  expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(tol);
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(tol);
};

describe("stroke cleanup", () => {
  it("turns a horizontal with head and press into a straight line", () => {
    const lineStart = v(0.25, 0.3);
    const lineEnd = v(0.72, 0.3);
    const headStart = sub(lineStart, rotated(v(0.05, 0), -20));
    const pressEnd = add(lineEnd, rotated(v(0.03, 0), -15));
    const cleaned = clean([headStart, lineStart, v(0.5, 0.301), lineEnd, pressEnd]);
    expect(cleaned).toHaveLength(2);
    expect(collinear(cleaned)).toBe(true);
    expect(cleaned[0].y).toBeCloseTo(0.3, 2);
    expect(cleaned[1].y).toBeCloseTo(0.3, 2);
    expect(Math.abs(cleaned[0].x - headStart.x)).toBeLessThan(0.002);
    expect(Math.abs(cleaned[1].x - pressEnd.x)).toBeLessThan(0.002);
  });

  it("keeps a vertical with a curled entry full height", () => {
    const cleaned = clean([v(0.457, 0.066), v(0.477, 0.077), v(0.503, 0.111), v(0.49, 0.419), v(0.497, 0.472)]);
    expect(collinear(cleaned, 0.01)).toBe(true);
    expect(Math.abs(cleaned[0].y - 0.066)).toBeLessThan(0.005);
    expect(Math.abs(cleaned[0].x - cleaned[cleaned.length - 1].x)).toBeLessThan(0.02);
    near(cleaned[cleaned.length - 1], v(0.497, 0.472), 0.005);
  });

  it("preserves a vertical hook", () => {
    const corner = v(0.5, 0.8);
    const hookEnd = add(corner, rotated(v(0, 0.15), 120));
    const cleaned = clean([v(0.5, 0.2), v(0.5, 0.5), corner, hookEnd]);
    near(cleaned[cleaned.length - 1], hookEnd, 0.001);
    expect(maxTurn(cleaned)).toBeGreaterThanOrEqual(110);
    expect(cleaned).toHaveLength(3);
  });

  it("keeps a right-angle corner sharp", () => {
    const cleaned = clean([v(0.3, 0.3), v(0.5, 0.3), v(0.7, 0.3), v(0.7, 0.5), v(0.7, 0.7)]);
    expect(cleaned).toHaveLength(3);
    near(cleaned[1], v(0.7, 0.3), 0.001);
    expect(maxTurn(cleaned)).toBeCloseTo(90, 0);
  });

  it("trims a sharp brush entry serif", () => {
    const cleaned = clean([v(0.4385, 0.1406), v(0.4551, 0.1475), v(0.4805, 0.1748), v(0.4092, 0.3174), v(0.3408, 0.4297), v(0.3242, 0.4424)]);
    expect(cleaned[0].x).toBeGreaterThan(0.46);
    for (let i = 1; i < cleaned.length; i++) {
      expect(cleaned[i].x).toBeLessThan(cleaned[i - 1].x);
      expect(cleaned[i].y).toBeGreaterThan(cleaned[i - 1].y);
    }
    near(cleaned[cleaned.length - 1], v(0.3242, 0.4424), 0.01);
  });

  it("does not mistake a short corner limb for a serif", () => {
    const cleaned = clean([v(0.3, 0.3), v(0.38, 0.3), v(0.38, 0.7)]);
    expect(cleaned).toHaveLength(3);
    near(cleaned[0], v(0.3, 0.3), 0.001);
    expect(maxTurn(cleaned)).toBeCloseTo(90, 0);
  });

  it("keeps a sharp lead-in with little body behind it", () => {
    near(clean([v(0.5, 0.15), v(0.54, 0.18), v(0.48, 0.2839)])[0], v(0.5, 0.15), 0.001);
  });

  it("keeps a dot's bend but flattens its wobble", () => {
    const bent = [v(0.5, 0.2), v(0.53, 0.24), v(0.58, 0.25)];
    expect(clean(bent)).toHaveLength(3);
    const wobbly = [v(0.5, 0.2), v(0.52, 0.235), v(0.56, 0.26)];
    const flat = clean(wobbly);
    expect(flat).toHaveLength(2);
    near(flat[0], wobbly[0], 0.0001);
    near(flat[1], wobbly[2], 0.0001);
  });

  it("collapses a noisy straight line to two vertices", () => {
    const stroke = Array.from({ length: 30 }, (_, i) => v(0.1 + (0.8 * i) / 29, 0.5 + (i % 2 === 0 ? 0.0025 : -0.0025)));
    const cleaned = clean(stroke);
    expect(cleaned).toHaveLength(2);
    expect(cleaned[0].x).toBeCloseTo(0.1, 2);
    expect(cleaned[1].x).toBeCloseTo(0.9, 2);
  });

  it("keeps and smooths a gentle curve", () => {
    const stroke = Array.from({ length: 13 }, (_, i) => {
      const a = ((180 + (90 * i) / 12) * Math.PI) / 180;
      return v(0.6 + Math.cos(a) * 0.5, 0.7 + Math.sin(a) * 0.5);
    });
    const cleaned = clean(stroke);
    near(cleaned[0], stroke[0], 0.02);
    near(cleaned[cleaned.length - 1], stroke[stroke.length - 1], 0.02);
    expect(cleaned.length).toBeGreaterThanOrEqual(4);
    expect(maxTurn(cleaned)).toBeLessThan(20);
  });

  it("simplify keeps endpoints and far vertices; degenerate input passes through", () => {
    expect(simplify([v(0, 0), v(0.5, 0.001), v(1, 0), v(1, 1)], 0.01)).toEqual([v(0, 0), v(1, 0), v(1, 1)]);
    expect(clean([])).toHaveLength(0);
    expect(clean([v(0.3, 0.3)])).toEqual([v(0.3, 0.3)]);
    expect(clean([v(0.3, 0.3), v(0.3, 0.3)])).toEqual([v(0.3, 0.3), v(0.3, 0.3)]);
  });

  it("counts trims", () => {
    const stats = new CleanupStats();
    clean([sub(v(0.25, 0.3), rotated(v(0.05, 0), -20)), v(0.25, 0.3), v(0.72, 0.3)], stats);
    clean([v(0.5, 0.2), v(0.52, 0.235), v(0.56, 0.26)], stats);
    expect(stats.strokes).toBe(2);
    expect(stats.dots).toBe(1);
    expect(stats.headsTrimmed).toBe(1);
    expect(stats.tailsTrimmed).toBe(0);
    expect(stats.describe()).toMatch(/^2 strokes \(1 dots\)/);
  });
});
