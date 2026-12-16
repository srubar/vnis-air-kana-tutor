// Per-stroke judge tests on KanjiVG data. The reported leaks — a hook drawn as a plain line, a "<" drawn as "|",
// the other stroke of a crossing pair — must be refused with the teachable reason, while sloppy but
// correct strokes still pass.
import { describe, expect, it } from "vitest";
import { defaults, endpointTolerance, shapeTolerance } from "../../src/core/config.ts";
import { normalized, scale, add, sub } from "../../src/core/geometry.ts";
import { allCharacters } from "../../src/data/kanaStore.ts";
import {
  analyzeReference, describe as describeResult, evaluate, requiredCorners, SHORT_STROKE_MAX_LEN,
} from "../../src/matcher/judge.ts";
import * as variants from "../../src/matcher/variants.ts";
import { STROKE_FIXTURES, fixtureDrawing, fixtureMatches } from "../fixtures/strokes.ts";
import { analysis, chord, shift, stroke, verdict } from "../helpers.ts";

const LOOP_STROKES: Record<string, number> = { ほ: 3, む: 1, す: 1, ま: 2, よ: 1, な: 3, は: 2 };

describe("腦 (KanjiVG): 巛 is three '<' strokes, not three verticals", () => {
  it("refuses a vertical for each bent stroke", () => {
    for (const index of [4, 5, 6]) {
      const reference = analysis("腦", index);
      expect(requiredCorners(reference).length, `stroke ${index} bends once`).toBe(1);
      expect(verdict(reference, chord(reference)), `stroke ${index} drawn straight`).toBe("missingBend");
      expect(verdict(reference, stroke("腦", index)), `stroke ${index} median`).toBe("ok");
    }
  });
});

describe("brush entry flicks", () => {
  it("are optional by default but configurable", () => {
    const flicked = [{ x: 0.66, y: 0.55 }, { x: 0.685, y: 0.58 }, { x: 0.525, y: 0.77 }];
    const lenient = analyzeReference(flicked, defaults());
    expect(lenient.corners.length, "the synthetic flick is detected").toBe(1);
    expect(lenient.corners[0].required, "too short a segment to demand").toBe(false);
    expect(verdict(lenient, chord(lenient))).toBe("ok");
    const strictConfig = { ...defaults(), min_segment_len: 0, corner_min_depth: 0 };
    const strict = analyzeReference(flicked, strictConfig);
    expect(requiredCorners(strict).length).toBe(1);
    expect(verdict(strict, chord(strict), strictConfig)).toBe("missingBend");
  });
});

describe("every reference", () => {
  it("passes itself (all kana + test kanji)", () => {
    let checked = 0;
    const failures: string[] = [];
    for (const character of allCharacters()) {
      character.samples.forEach((s, k) => {
        const result = evaluate(analyzeReference(s, defaults()), s, defaults());
        if (result.verdict !== "ok") failures.push(`${character.char} s${k + 1}: ${describeResult(result)}`);
        checked++;
      });
    }
    expect(failures).toEqual([]);
    expect(checked).toBeGreaterThan(300);
  });
});

describe("tolerances", () => {
  it("scale with stroke length within bounds", () => {
    const c = defaults();
    expect(shapeTolerance(c, 0.8)).toBeCloseTo(c.shape_tolerance_max, 4);
    expect(shapeTolerance(c, 0.1)).toBeCloseTo(c.shape_tolerance_min, 4);
    expect(shapeTolerance(c, 0.4)).toBeCloseTo(0.4 * c.shape_tolerance_scale, 4);
    expect(endpointTolerance(c, 0.8)).toBeCloseTo(c.endpoint_tolerance_max, 4);
    expect(endpointTolerance(c, 0.1)).toBeCloseTo(c.endpoint_tolerance_min, 4);
  });
});

describe("overshoot", () => {
  it("a real overshoot is clipped, not punished", () => {
    const reference = analysis("え", 1);
    const drawn = STROKE_FIXTURES.find((f) => f.name.startsWith("A:"))!.points!;
    const result = evaluate(reference, drawn, defaults());
    expect(result.verdict, describeResult(result)).toBe("ok");
    expect(result.overshootLength).toBeGreaterThan(0.2);
    expect(verdict(reference, drawn, { ...defaults(), end_overshoot_scale: 0 }), "0 grades the raw stroke").toBe("shape");
  });

  it("forgiveness is bounded", () => {
    for (const [char, index] of [["一", 0], ["え", 1], ["土", 0], ["二", 1]] as const) {
      const reference = analysis(char, index);
      const median = stroke(char, index);
      expect(verdict(reference, variants.overshoot(median, 1.3)), `${char} s${index + 1} a little past`).toBe("ok");
      expect(verdict(reference, variants.overshoot(median, 2.0)), `${char} s${index + 1} twice as long`).not.toBe("ok");
    }
    expect(verdict(analysis("土", 0), variants.overshoot(stroke("土", 0), 1.8)), "土's short bar overrun would make it 士").not.toBe("ok");
  });

  it("loop strokes tolerate a final overshoot", () => {
    for (const char of ["ほ", "す"]) {
      const index = LOOP_STROKES[char];
      expect(verdict(analysis(char, index), variants.overshoot(stroke(char, index), 1.3)), char).toBe("ok");
    }
  });

  it("a tail that doubles back is not clipped as overshoot", () => {
    const reference = analysis("ね", 1);
    const median = stroke("ね", 1);
    const offset = scale(normalized({ x: 0.5, y: 0.5 }), endpointTolerance(defaults(), reference.length) * 0.5);
    const result = evaluate(reference, shift(median, offset.x, offset.y), defaults());
    expect(result.verdict, describeResult(result)).toBe("ok");
    expect(result.overshootLength).toBe(0);
    const line = analyzeReference([{ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }], defaults());
    const straight = evaluate(line, [{ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, { x: 0.95, y: 0.5 }], defaults());
    expect(straight.verdict).toBe("ok");
    expect(straight.overshootLength).toBeCloseTo(0.15, 1);
    const doubled = evaluate(line, [{ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, { x: 0.9, y: 0.5 }, { x: 0.9, y: 0.42 }, { x: 0.8, y: 0.42 }], defaults());
    expect(doubled.overshootLength).toBe(0);
  });

  it("a late hook cut may sit within one gap of the end (我 s5)", () => {
    const reference = analysis("我", 4);
    const required = requiredCorners(reference);
    expect(required.length).toBe(1);
    expect(required[0].fraction).toBeGreaterThan(0.9);
    const median = stroke("我", 4);
    const result = evaluate(reference, median, defaults());
    expect(result.verdict).toBe("ok");
    expect(result.turnErrorDeg).toBeLessThan(10);
    expect(verdict(reference, variants.overshoot(median, 1.3))).toBe("ok");
    expect(verdict(reference, variants.hookRemoved(median, required[0].fraction))).not.toBe("ok");
  });
});

describe("hooks: only bends deep enough to matter are demanded", () => {
  it("textbook flick tails are not demanded", () => {
    const eBar = analysis("え", 0);
    expect(eBar.corners.length).toBe(1);
    expect(eBar.corners[0].depth).toBeLessThan(defaults().corner_min_depth);
    expect(requiredCorners(eBar).length).toBe(0);
    expect(verdict(eBar, [{ x: 0.37, y: 0.12 }, { x: 0.56, y: 0.16 }])).toBe("ok");
    expect(requiredCorners(analysis("月", 1)).length, "月's fold is demanded, its small end hook is not").toBe(1);
  });

  it("real hooks stay required with a depth above the bar", () => {
    for (const [char, index] of [["腦", 4], ["腦", 5], ["腦", 6], ["也", 0], ["也", 2], ["力", 0], ["心", 1]] as const) {
      const reference = analysis(char, index);
      const required = requiredCorners(reference);
      expect(required.length, `${char} s${index + 1}`).toBeGreaterThan(0);
      for (const corner of required) expect(corner.depth).toBeGreaterThanOrEqual(defaults().corner_min_depth);
      const last = required[required.length - 1];
      expect(verdict(reference, variants.hookRemoved(stroke(char, index), last.fraction)), `${char} s${index + 1} without its last hook`).not.toBe("ok");
    }
  });
});

describe("shallow curves", () => {
  it("must be drawn curved", () => {
    for (const [char, index, corners] of [["し", 0, 0], ["う", 1, 1]] as const) {
      const reference = analysis(char, index);
      const median = stroke(char, index);
      expect(requiredCorners(reference).length, `${char} required corners`).toBe(corners);
      expect(verdict(reference, median)).toBe("ok");
      const straight = evaluate(reference, variants.straightChord(median), defaults());
      expect(straight.verdict, `${char} drawn straight`).toBe("missingBend");
      expect(straight.bendFraction).toBeGreaterThanOrEqual(0.2);
      expect(straight.bendFraction).toBeLessThanOrEqual(0.8);
    }
    const ku = analysis("く", 0);
    expect(requiredCorners(ku).length).toBe(1);
    expect(requiredCorners(ku)[0].fraction).toBeGreaterThanOrEqual(0.35);
    expect(requiredCorners(ku)[0].fraction).toBeLessThanOrEqual(0.65);
    const kuMedian = stroke("く", 0);
    expect(verdict(ku, kuMedian)).toBe("ok");
    expect(verdict(ku, variants.straightChord(kuMedian))).toBe("missingBend");
    expect(verdict(ku, variants.mirroredAcrossChord(kuMedian))).not.toBe("ok");
  });

  it("gently curved strokes may be drawn straight", () => {
    for (const [char, index] of [["九", 0], ["人", 0], ["大", 1], ["ノ", 0]] as const) {
      const reference = analysis(char, index);
      expect(reference.bulgeDepth, `${char} bows only gently`).toBeLessThan(defaults().bend_min_depth);
      expect(verdict(reference, chord(reference)), `${char} drawn straight`).toBe("ok");
    }
  });
});

describe("position", () => {
  it("a small offset is forgiven up to the endpoint tolerance", () => {
    const reference = analysis("え", 1);
    const median = stroke("え", 1);
    expect(verdict(reference, shift(median, 0.12, 0))).toBe("ok");
    expect(verdict(reference, shift(median, 0, 0.12))).toBe("ok");
    expect(verdict(reference, shift(median, 0.25, 0))).toBe("wrongStart");
  });
});

describe("Recorded fixtures", () => {
  for (const fixture of STROKE_FIXTURES) {
    it(fixture.name, () => {
      const median = stroke(fixture.character, fixture.stroke);
      const result = evaluate(analyzeReference(median, defaults()), fixtureDrawing(fixture, median), defaults());
      expect(fixtureMatches(fixture, result.verdict), `expected ${fixture.expect}, got ${describeResult(result)}`).toBe(true);
    });
  }
});

describe("plain strokes and degenerate input", () => {
  it("a straight stroke has no corners; wandering off is refused", () => {
    const yi = analysis("一", 0);
    expect(yi.corners.length).toBe(0);
    expect(verdict(yi, stroke("一", 0))).toBe("ok");
    expect(verdict(yi, [yi.points[0], add(yi.points[0], { x: 0.05, y: 0.6 })])).not.toBe("ok");
  });

  it("degenerate input is off shape", () => {
    const yi = analysis("一", 0);
    expect(verdict(yi, [])).toBe("shape");
    expect(verdict(yi, [{ x: 0.1, y: 0.5 }])).toBe("shape");
    expect(verdict(yi, [{ x: 0.1, y: 0.5 }, { x: 0.1, y: 0.5 }])).toBe("shape");
  });

  it("describe names the verdict", () => {
    expect(describeResult(evaluate(analysis("一", 0), stroke("一", 0), defaults()))).toMatch(/^ok /);
  });
});

describe("short strokes (dakuten, dots)", () => {
  it("ぎ dakuten forgives finger misplacement", () => {
    for (const index of [4, 5]) {
      const mark = analysis("ぎ", index);
      expect(mark.length).toBeLessThan(SHORT_STROKE_MAX_LEN);
      const median = stroke("ぎ", index);
      expect(verdict(mark, median)).toBe("ok");
      expect(verdict(mark, shift(median, 0.05, 0.05))).toBe("ok");
      expect(verdict(mark, shift(median, 0.06, 0))).toBe("ok");
      const stretched = [median[0], add(median[0], scale(sub(median[median.length - 1], median[0]), 1.6))];
      expect(verdict(mark, stretched), "drawn longer").toBe("ok");
      expect(verdict(mark, chord(mark)), "a straight tick").toBe("ok");
    }
  });

  it("じ dakuten landed off and drawn long still passes", () => {
    for (const index of [1, 2]) {
      const mark = analysis("じ", index);
      const median = stroke("じ", index);
      const doubled = [median[0], add(median[0], scale(sub(median[median.length - 1], median[0]), 2))];
      expect(verdict(mark, shift(doubled, 0.08, 0.08))).toBe("ok");
      expect(verdict(mark, shift(median, 0.25, 0))).toBe("wrongStart");
    }
  });

  it("じ dakuten: a giant slash is not a dot", () => {
    const mark = analysis("じ", 1);
    const median = stroke("じ", 1);
    const direction = normalized(sub(median[median.length - 1], median[0]));
    const centre = scale(add(median[0], median[median.length - 1]), 0.5);
    expect(verdict(mark, [sub(centre, scale(direction, 0.25)), add(centre, scale(direction, 0.25))])).not.toBe("ok");
  });

  it("ぎ dakuten direction is still enforced", () => {
    expect(verdict(analysis("ぎ", 4), variants.reversed(stroke("ぎ", 4)))).not.toBe("ok");
  });
});

describe("loop strokes", () => {
  it("are classified", () => {
    for (const [char, index] of Object.entries(LOOP_STROKES)) {
      const reference = analysis(char, index);
      expect(reference.isLoop, `${char} has a loop stroke`).toBe(true);
      expect(Math.abs(reference.loopWindingDeg)).toBeGreaterThan(150);
      const straight = evaluate(reference, chord(reference), defaults());
      expect(straight.verdict, `${char} drawn straight`).toBe("missingBend");
      expect(straight.bendFraction).toBeGreaterThanOrEqual(0);
    }
    for (const plain of ["ん", "つ", "の", "一"]) expect(analysis(plain, 0).isLoop, plain).toBe(false);
  });

  it("accept resized and smoothed loops", () => {
    for (const char of ["ほ", "む", "す"]) {
      const index = LOOP_STROKES[char];
      const reference = analysis(char, index);
      const median = stroke(char, index);
      expect(verdict(reference, median)).toBe("ok");
      expect(verdict(reference, variants.loopResized(median, 0.5)), `${char} small loop`).toBe("ok");
      expect(verdict(reference, variants.loopResized(median, 2.0)), `${char} big loop`).toBe("ok");
      expect(verdict(reference, shift(variants.smoothed(median, 3), 0.03, 0)), `${char} smoothed + offset`).toBe("ok");
    }
  });

  it("refuse missing or reversed loops", () => {
    for (const char of ["ほ", "す", "ま"]) {
      const index = LOOP_STROKES[char];
      const reference = analysis(char, index);
      const median = stroke(char, index);
      const straight = evaluate(reference, chord(reference), defaults());
      expect(straight.verdict).toBe("missingBend");
      expect(straight.bendFraction).toBeGreaterThanOrEqual(0);
      expect(verdict(reference, variants.loopRemoved(median)), `${char} loop cut out`).toBe("missingBend");
      expect(verdict(reference, variants.mirroredAcrossChord(median)), `${char} loop wound the wrong way`).toBe("missingBend");
    }
  });
});
