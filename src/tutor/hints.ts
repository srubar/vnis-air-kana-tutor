// Hint escalation within one attempt, driven by misses on the current stroke. Thresholds
// live in the config table (marker/ghost/animate_after_attempts).
import type { Config } from "../core/config.ts";

export const HINT_NONE = 1;
export const HINT_OUTLINE = 2;
export const HINT_MARKER = 3;
export const HINT_ANIMATE_STROKE = 4;
export const HINT_ANIMATE_CHARACTER = 5;
export type HintTier = 1 | 2 | 3 | 4 | 5;

/** Highest tier whose miss threshold has been reached (thresholds may be configured out of order). */
export function tierFor(missesOnStroke: number, config: Config): HintTier {
  let tier: HintTier = HINT_NONE;
  const thresholds: [HintTier, number][] = [
    [HINT_OUTLINE, config.outline_after_misses],
    [HINT_MARKER, config.marker_after_misses],
    [HINT_ANIMATE_STROKE, config.animate_stroke_after_misses],
    [HINT_ANIMATE_CHARACTER, config.animate_char_after_misses],
  ];
  for (const [candidate, threshold] of thresholds) {
    if (missesOnStroke >= threshold && candidate > tier) tier = candidate;
  }
  return tier;
}
