// Guided and free mode on whole characters.
import { describe, expect, it } from "vitest";
import { defaults } from "../../src/core/config.ts";
import type { Point, Vec2 } from "../../src/core/types.ts";
import { requireCharacter } from "../../src/data/kanaStore.ts";
import { GuidedAttempt } from "../../src/matcher/guided.ts";
import { gradeFree, refit } from "../../src/matcher/free.ts";
import * as v from "../../src/matcher/variants.ts";
import { assignWithUnmatched, solveSquare } from "../../src/matcher/hungarian.ts";

const timed = (stroke: Vec2[], t0: number): Point[] => stroke.map((p, i) => ({ ...p, t: t0 + i * 20 }));

describe("Hungarian solver", () => {
  it("finds the minimum-cost assignment", () => {
    expect(solveSquare([[4, 1, 3], [2, 0, 5], [3, 2, 2]])).toEqual([1, 0, 2]);
  });
  it("leaves rows unmatched when matching costs more", () => {
    expect(assignWithUnmatched([[1, 50], [50, 50]], 2, 2, 4)).toEqual([[0, 0]]);
  });
});

describe("guided mode", () => {
  const sa = requireCharacter("さ");

  it("accepts the reference strokes one by one", () => {
    const g = new GuidedAttempt("さ", sa.samples, defaults(), "mouse");
    sa.samples.forEach((s, i) => expect(g.submit(timed(s, i * 1000)).accepted).toBe(true));
    const result = g.result();
    expect(result.passed).toBe(true);
    expect(result.misses).toBe(0);
    expect(result.strokes).toHaveLength(3);
  });

  it("rejects a wrong stroke with its reason and escalates hints", () => {
    const g = new GuidedAttempt("さ", sa.samples, defaults(), "touch");
    const step = g.submit(timed(v.reversed(sa.samples[0]), 0));
    expect(step.accepted).toBe(false);
    expect(step.verdict.errors).toEqual(["reversed"]);
    expect(step.hintTier).toBe(2);
    g.submit(timed(v.reversed(sa.samples[0]), 500));
    expect(g.hintTier).toBe(3);
    expect(g.submit(timed(sa.samples[0], 1000)).accepted).toBe(true);
    expect(g.hintTier, "tier resets on the next stroke").toBe(1);
    expect(g.maxTier).toBe(3);
  });

  it("the hint button raises the tier and giving up fails the attempt", () => {
    const g = new GuidedAttempt("さ", sa.samples, defaults(), "touch");
    expect(g.requestHint()).toBe(2);
    expect(g.requestHint()).toBe(3);
    g.giveUp();
    expect(g.hintTier).toBe(5);
    expect(g.result().passed).toBe(false);
  });
});

describe("free mode", () => {
  const shi = requireCharacter("シ");
  const tsu = requireCharacter("ツ");
  const opts = { source: "touch" as const, lookalikes: [tsu] };

  it("passes a correct drawing", () => {
    expect(gradeFree(shi, shi.samples, defaults(), opts).passed).toBe(true);
  });

  it("reports order, missing, merged, split and extra strokes", () => {
    const errors = (drawing: Vec2[][]) => gradeFree(shi, drawing, defaults(), opts).strokes.flatMap((s) => s.errors);
    const sa = requireCharacter("さ");
    const errorsSa = (drawing: Vec2[][]) => gradeFree(sa, drawing, defaults(), { source: "touch" }).strokes.flatMap((s) => s.errors);
    expect(errorsSa(v.swapStrokes(sa.samples, 0, 1))).toContain("order");
    expect(errors(v.dropStroke(shi.samples, 2))).toContain("missing");
    expect(errorsSa(v.mergeStrokes(sa.samples, 1))).toContain("merged");
    expect(errorsSa(v.splitStroke(sa.samples, 2))).toContain("split");
    expect(errors([...shi.samples, [{ x: 0.1, y: 0.9 }, { x: 0.3, y: 0.95 }]])).toContain("extra");
  });

  it("separates placement from shape by re-fitting", () => {
    const small = shi.samples.map((s) => s.map((p) => ({ x: 0.1 + p.x * 0.45, y: 0.1 + p.y * 0.45 })));
    const result = gradeFree(shi, small, defaults(), opts);
    expect(result.passed).toBe(false);
    expect(result.strokes[0].errors).toEqual(["placement"]);
    expect(result.placement!.scale).toBeCloseTo(0.45, 1);
    const fitted = refit(small, shi.samples);
    expect(fitted.placement.dx).toBeLessThan(0);
  });

  it("recognises a look-alike drawn instead of the target", () => {
    const result = gradeFree(shi, tsu.samples, defaults(), opts);
    expect(result.passed).toBe(false);
    expect(result.confusedWith).toBe("ツ");
  });
});
