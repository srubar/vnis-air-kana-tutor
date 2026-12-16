// Attempt → FSRS rating. Pure and configurable:
//   Again — not passed, or misses per expected stroke above struggle_failure_ratio
//           (a 1-stroke kana forgives one miss, a 4-stroke two)
//   Hard  — passed but with misses or hint tier ≥ 3
//   Good  — passed, at most a faint-outline hint
//   Easy  — passed with no misses and no hints, below the time threshold
import type { AttemptResult } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { HINT_MARKER, HINT_NONE } from "./hints.ts";
import { Rating, type Grade } from "./scheduler.ts";

export function ratingFor(result: AttemptResult, strokeCount: number, config: Config): Grade {
  const budget = Math.round(strokeCount * config.struggle_failure_ratio);
  if (!result.passed || result.gaveUp || result.misses > budget) return Rating.Again;
  const tier = result.maxHintTier ?? HINT_NONE;
  if (result.misses > 0 || tier >= HINT_MARKER) return Rating.Hard;
  const fast = result.durationMs !== undefined && result.durationMs <= config.easy_max_seconds_per_stroke * 1000 * strokeCount;
  if (tier === HINT_NONE && result.hintsUsed === 0 && fast) return Rating.Easy;
  return Rating.Good;
}
