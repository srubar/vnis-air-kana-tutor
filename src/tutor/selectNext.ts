// Choosing the next item, in order of priority:
//   1. items due for review (most forgotten first)
//   2. look-alike pairs drilled together once both are learned (the partner of the item just practised)
//   3. characters with the learner's frequent error types that were recently struggled with
//   4. new items (random or gojūon rows, see new_order; new_per_session per session)
// then, if nothing else applies, extra practice of the least recently seen learned character.
// Pure: time, recent history and randomness come in as arguments.
import type { Script } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import type { Rng } from "../core/rng.ts";
import { lookalikesOf } from "../data/lookalikes.ts";
import { isLearned, frequentErrors, type LearnerModel } from "./learnerModel.ts";
import { newCandidates } from "./curriculum.ts";
import { isDue, retrievability, Rating } from "./scheduler.ts";

export type SelectionReason = "due" | "lookalike" | "weakness" | "new" | "practice" | "random";
export type Selection = { char: string; reason: SelectionReason };

export type SelectionContext = {
  now: number;
  config: Config;
  scripts: readonly Script[];
  /** Characters practised this session, most recent first. */
  recent: readonly string[];
  /** New characters already introduced this session. */
  introducedThisSession: number;
  rng: Rng;
  /** Characters the app can teach (defaults to every character of the enabled scripts). */
  allowed?: (char: string) => boolean;
};

/** The next new character: a random one in random order mode, else the first in teaching order. */
function pickNew(fresh: readonly string[], ctx: SelectionContext): string {
  return ctx.config.new_order === "random" ? ctx.rng.pick(fresh) : fresh[0];
}

export function selectNext(model: LearnerModel, ctx: SelectionContext): Selection | null {
  const allowed = ctx.allowed ?? (() => true);
  const notJustSeen = (c: string): boolean => c !== ctx.recent[0];
  const states = Object.values(model.chars).filter((s) => allowed(s.char));

  // Control arm for the evaluation: same curriculum and new-item budget, random order.
  if (ctx.config.selection === "random") {
    const seen = states.map((s) => s.char).filter(notJustSeen);
    const fresh = ctx.introducedThisSession < ctx.config.new_per_session ? newCandidates(model, ctx.config, ctx.scripts).filter(allowed) : [];
    const pool = fresh.length > 0 ? [...seen, pickNew(fresh, ctx)] : seen;
    if (pool.length === 0) return null;
    const char = ctx.rng.pick(pool);
    return { char, reason: fresh.includes(char) ? "new" : "random" };
  }

  // 1. Due reviews, the most forgotten first.
  const due = states
    .filter((s) => isDue(s.card, ctx.now) && notJustSeen(s.char))
    .sort((a, b) => retrievability(a.card, ctx.now) - retrievability(b.card, ctx.now));
  if (due.length > 0) return { char: due[0].char, reason: "due" };

  // 2. Look-alike partner of the item just practised, when both are learned.
  const last = ctx.recent[0];
  if (last && isLearned(model.chars[last])) {
    const partner = lookalikesOf(last).find((c) => allowed(c) && isLearned(model.chars[c]) && !ctx.recent.slice(0, 4).includes(c));
    if (partner) return { char: partner, reason: "lookalike" };
  }

  // 3. Recently struggled characters showing the learner's frequent error types.
  const frequent = frequentErrors(model).slice(0, 2);
  if (frequent.length > 0) {
    const weak = states
      .filter((s) => (s.lastRating === Rating.Again || s.lastRating === Rating.Hard) && !ctx.recent.slice(0, 5).includes(s.char))
      .map((s) => ({ s, weight: frequent.reduce((sum, e) => sum + (s.errorCounts[e] ?? 0), 0) / Math.max(1, s.attempts) }))
      .filter(({ weight }) => weight > 0)
      .sort((a, b) => b.weight - a.weight);
    if (weak.length > 0) return { char: weak[0].s.char, reason: "weakness" };
  }

  // 4. New characters.
  if (ctx.introducedThisSession < ctx.config.new_per_session) {
    const fresh = newCandidates(model, ctx.config, ctx.scripts).filter(allowed);
    if (fresh.length > 0) return { char: pickNew(fresh, ctx), reason: "new" };
  }

  // 5. Extra practice: least recently seen learned character (random among ties), else anything new.
  const practice = states.filter((s) => s.attempts > 0 && notJustSeen(s.char)).sort((a, b) => (a.lastSeen ?? 0) - (b.lastSeen ?? 0));
  if (practice.length > 0) {
    const oldest = practice.filter((s) => s.lastSeen === practice[0].lastSeen);
    return { char: ctx.rng.pick(oldest).char, reason: "practice" };
  }
  const fresh = newCandidates(model, ctx.config, ctx.scripts).filter(allowed);
  return fresh.length > 0 ? { char: pickNew(fresh, ctx), reason: "new" } : null;
}
