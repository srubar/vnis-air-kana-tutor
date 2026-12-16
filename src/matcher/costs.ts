// Continuous cost of matching one drawn stroke to one reference stroke: the judge's
// diagnostics normalised by their tolerances, plus a penalty when the judge does not accept the pair.
import type { Config } from "../core/config.ts";
import type { JudgeResult } from "./judge.ts";

/** Caps one normalised term, so one far-off endpoint (a missing bend carried straight on, a stroke cut
 *  short) still leaves the pair cheaper than two unmatched strokes, and infinities stay finite. */
export const TERM_CAP = 3;

const term = (value: number, tolerance: number): number =>
  tolerance > 0 && Number.isFinite(value) ? Math.min(value / tolerance, TERM_CAP) : TERM_CAP;

export function pairCost(result: JudgeResult, config: Config): number {
  const penalty = result.verdict === "ok" ? 0 : config.free_not_ok_penalty;
  // A reversed stroke lies on the reference with both ends swapped (the judge checked both within
  // tolerance): it is the right stroke drawn backwards, not a different stroke.
  if (result.verdict === "reversed") return 3 + penalty;
  return term(result.meanDistance, result.shapeTolerance)
    + term(result.startDistance, result.endpointTolerance)
    + term(result.endDistance, result.endpointTolerance)
    + penalty;
}
