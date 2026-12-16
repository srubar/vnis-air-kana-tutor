// The per-stroke attack/sloppiness checks, shared by
// scripts/sweep.ts and test/matcher/variants.test.ts so a threshold change is judged on the same
// attacks everywhere.
import type { Vec2 } from "../core/types.ts";
import { endpointTolerance, type Config } from "../core/config.ts";
import { normalized, scale } from "../core/geometry.ts";
import { evaluate, requiredCorners, SHORT_STROKE_MAX_LEN, type JudgeResult, type ReferenceAnalysis } from "./judge.ts";
import * as variants from "./variants.ts";

/** "pass" / "fail" are checked; "" is informational only. */
export type Expectation = "pass" | "fail" | "";
export type SweepCheck = { variant: string; expect: Expectation; result: JudgeResult; wrong: boolean };

export function strokeChecks(reference: ReferenceAnalysis, stroke: Vec2[], config: Config): SweepCheck[] {
  const short = reference.length < SHORT_STROKE_MAX_LEN;
  const required = requiredCorners(reference);
  const mustBend = required.length > 0 || reference.isLoop || reference.bulgeDepth >= config.bend_min_depth;
  const tolerance = endpointTolerance(config, reference.length);
  // Three smoothing passes erase a hook spanning only the last two samples, so the smoothed variant is
  // informational when a required corner sits in the final tenth.
  const lateHook = required.some((c) => c.fraction > 0.85);
  const checks: SweepCheck[] = [];
  const check = (variant: string, drawing: Vec2[], expect: Expectation): void => {
    const result = evaluate(reference, drawing, config);
    const wrong = (expect === "pass" && result.verdict !== "ok") || (expect === "fail" && result.verdict === "ok");
    checks.push({ variant, expect, result, wrong });
  };
  check("median", stroke, "pass");
  check("smoothed x3", variants.smoothed(stroke, 3), lateHook ? "" : "pass");
  check("shifted half tolerance", variants.shifted(stroke, scale(normalized({ x: 0.5, y: 0.5 }), tolerance * 0.5)), "pass");
  check("shifted 0.25", variants.shifted(stroke, { x: 0.25, y: 0 }), "fail");
  check("reversed", variants.reversed(stroke), short ? "" : "fail");
  check("straight chord", variants.straightChord(stroke), mustBend ? "fail" : "");
  check("mirrored across chord", variants.mirroredAcrossChord(stroke), reference.isLoop || reference.bulgeDepth >= config.bend_min_depth ? "fail" : "");
  if (!short) {
    check("overshoot x1.3", variants.overshoot(stroke, 1.3), "pass");
    check("overshoot x2.0", variants.overshoot(stroke, 2.0), "fail");
  }
  required.forEach((corner, k) => {
    check(`corner ${k} removed`, variants.cornerRemoved(stroke, corner.fraction), "fail");
    check(`hook ${k} removed`, variants.hookRemoved(stroke, corner.fraction), "fail");
  });
  if (reference.isLoop) {
    // Informational: a loop inside a large curve (あ s3, お s2, ぬ/め s2) still winds enough without it.
    check("loop removed", variants.loopRemoved(stroke), "");
    check("loop half size", variants.loopResized(stroke, 0.5), "pass");
  }
  check("retrace removed", variants.retraceRemoved(stroke), "");
  return checks;
}
