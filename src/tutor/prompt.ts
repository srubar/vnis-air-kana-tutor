// How a target is prompted. In a review or timed-challenge session every character is prompted by
// romaji (+ script, audio) only and has to be drawn from memory. In a learn session a new character is
// shown and copied, and only a learned one is drawn from memory.
// The glyph is revealed by a hint of tier ≥ 2 (outline), "Show me", or the end of the attempt.
import { isLearned, type CharState } from "./learnerModel.ts";

export type PromptKind = "copy" | "recall";
export type PromptPref = "recall" | "copy";
export type SessionKind = "guided" | "free" | "challenge";

/** Recall in review/challenge sessions, and in learn sessions once the character is learned (passed at least once). */
export function promptFor(state: CharState | undefined, pref: PromptPref, session: SessionKind = "guided"): PromptKind {
  if (pref !== "recall") return "copy";
  return session !== "guided" || isLearned(state) ? "recall" : "copy";
}
