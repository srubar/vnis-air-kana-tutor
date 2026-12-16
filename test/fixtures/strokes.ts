// Real and reproduced drawings with the verdict the judge must give them. Shared by the matcher tests and scripts/sweep.ts.
// `points` are unit-square coordinates; `variant` names a variants.ts function applied to the reference
// stroke instead. `expect` is a verdict or "REJECT" (anything but ok).
// A–F are digitized from a phone recording of a person writing え (stroke 2 unless noted).
import type { Vec2 } from "../../src/core/types.ts";
import type { Verdict } from "../../src/matcher/judge.ts";
import * as variants from "../../src/matcher/variants.ts";

export type StrokeFixture = {
  name: string;
  character: string;
  stroke: number;
  expect: Verdict | "REJECT";
  points?: Vec2[];
  variant?: "straightChord";
};

const v = (x: number, y: number): Vec2 => ({ x, y });

export const STROKE_FIXTURES: StrokeFixture[] = [
  {
    name: "A: え s2, correct shape, final sweep runs 0.28 past the end",
    character: "え", stroke: 1, expect: "ok",
    points: [
      v(0.338, 0.326), v(0.511, 0.293), v(0.7, 0.255), v(0.643, 0.387),
      v(0.467, 0.58), v(0.318, 0.725), v(0.333, 0.615), v(0.351, 0.629),
      v(0.524, 0.581), v(0.599, 0.598), v(0.608, 0.678), v(0.581, 0.76),
      v(0.561, 0.828), v(0.619, 0.81), v(0.716, 0.836), v(0.911, 0.832),
      v(1.051, 0.82),
    ],
  },
  {
    // Recorded against the pre-cleanup guide; translated by the cleanup's start shift (+0.014, +0.029)
    // to keep the recorded offset from the guide (0.155, near the 0.18 tolerance).
    name: "B+C: え s2 in two touches joined, wave drawn small, long final sweep",
    character: "え", stroke: 1, expect: "ok",
    points: [
      v(0.304, 0.289), v(0.504, 0.229), v(0.694, 0.249), v(0.644, 0.389),
      v(0.504, 0.599), v(0.374, 0.759), v(0.374, 0.789),
      v(0.444, 0.619), v(0.564, 0.619), v(0.594, 0.619), v(0.584, 0.729),
      v(0.584, 0.849), v(0.724, 0.889), v(1.004, 0.849), v(1.094, 0.789),
    ],
  },
  {
    name: "D: え s2 started a bar's width too high and right",
    character: "え", stroke: 1, expect: "wrongStart",
    points: [
      v(0.44, 0.18), v(0.66, 0.21), v(0.63, 0.35), v(0.47, 0.57),
      v(0.30, 0.79), v(0.30, 0.78), v(0.30, 0.74), v(0.41, 0.69),
      v(0.45, 0.68), v(0.51, 0.63), v(0.55, 0.67), v(0.55, 0.77),
      v(0.60, 0.83), v(0.65, 0.82), v(0.83, 0.90), v(0.95, 0.91),
      v(0.93, 0.87), v(0.87, 0.89),
    ],
  },
  {
    name: "F: え s2 without its top bar (started at the diagonal)",
    character: "え", stroke: 1, expect: "wrongStart",
    points: [
      v(0.67, 0.29), v(0.63, 0.39), v(0.49, 0.62), v(0.37, 0.79),
      v(0.30, 0.81), v(0.47, 0.72), v(0.55, 0.67), v(0.59, 0.73),
      v(0.77, 0.77),
    ],
  },
  {
    name: "づ curve drawn ~0.2 too high: right shape, wrong place",
    character: "づ", stroke: 0, expect: "REJECT",
    points: [
      v(0.119, 0.191), v(0.324, 0.150), v(0.529, 0.126), v(0.683, 0.126),
      v(0.778, 0.164), v(0.819, 0.259), v(0.812, 0.362), v(0.761, 0.454),
      v(0.648, 0.515), v(0.495, 0.549), v(0.365, 0.560), v(0.317, 0.549),
    ],
  },
  { name: "く drawn as a straight line", character: "く", stroke: 0, expect: "missingBend", variant: "straightChord" },
  {
    name: "え s1 as a plain bar without the textbook flick tail",
    character: "え", stroke: 0, expect: "ok",
    points: [v(0.37, 0.12), v(0.56, 0.16)],
  },
];

/** The drawing of a fixture: its points, or its variant applied to the reference stroke. */
export function fixtureDrawing(fixture: StrokeFixture, referenceStroke: Vec2[]): Vec2[] {
  if (fixture.variant) return variants[fixture.variant](referenceStroke);
  return fixture.points!;
}

export function fixtureMatches(fixture: StrokeFixture, verdict: Verdict): boolean {
  return fixture.expect === "REJECT" ? verdict !== "ok" : verdict === fixture.expect;
}
