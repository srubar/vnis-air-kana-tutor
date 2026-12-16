// Learner model. Per character: FSRS card, attempts, passes, last seen, error-type counts.
// Global: error-type frequencies, streak. Per-script progress is derived. Updates are pure.
import type { AttemptResult, Script, StrokeError } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { ratingFor } from "./rating.ts";
import { newCard, review, State, type Grade, type StoredCard } from "./scheduler.ts";

export type ErrorCounts = Partial<Record<StrokeError, number>>;

export type CharState = {
  char: string;
  card: StoredCard;
  attempts: number;
  passes: number;
  /** ms epoch of the last attempt, null before the first. */
  lastSeen: number | null;
  lastRating: Grade | null;
  errorCounts: ErrorCounts;
  /** Consecutive attempts that rated Again (cleared by a pass). */
  lapsesInRow: number;
};

export type LearnerModel = {
  version: 1;
  chars: Record<string, CharState>;
  errorTotals: ErrorCounts;
  attempts: number;
  streak: { current: number; best: number; lastDay: string | null };
};

export const emptyModel = (): LearnerModel => ({
  version: 1,
  chars: {},
  errorTotals: {},
  attempts: 0,
  streak: { current: 0, best: 0, lastDay: null },
});

export function charState(model: LearnerModel, char: string, nowMs: number): CharState {
  return model.chars[char] ?? {
    char, card: newCard(nowMs), attempts: 0, passes: 0, lastSeen: null, lastRating: null, errorCounts: {}, lapsesInRow: 0,
  };
}

/** Learned = introduced and passed at least once. */
export const isLearned = (state: CharState | undefined): boolean => state !== undefined && state.passes > 0 && state.card.state !== State.New;

const dayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function addCounts(into: ErrorCounts, errors: StrokeError[]): ErrorCounts {
  const out = { ...into };
  for (const e of errors) out[e] = (out[e] ?? 0) + 1;
  return out;
}

/** Applies one finished attempt: rates it, schedules the card, counts errors, updates the streak. */
export function applyAttempt(model: LearnerModel, result: AttemptResult, strokeCount: number, nowMs: number, config: Config): { model: LearnerModel; rating: Grade } {
  const rating = ratingFor(result, strokeCount, config);
  const before = charState(model, result.char, nowMs);
  const errors = result.strokes.flatMap((s) => s.errors);
  const after: CharState = {
    ...before,
    card: review(before.card, rating, nowMs),
    attempts: before.attempts + 1,
    passes: before.passes + (result.passed ? 1 : 0),
    lastSeen: nowMs,
    lastRating: rating,
    errorCounts: addCounts(before.errorCounts, errors),
    lapsesInRow: result.passed ? 0 : before.lapsesInRow + 1,
  };
  const today = dayKey(nowMs);
  const yesterday = dayKey(nowMs - 86_400_000);
  const streak = { ...model.streak };
  if (streak.lastDay !== today) {
    streak.current = streak.lastDay === yesterday ? streak.current + 1 : 1;
    streak.lastDay = today;
    streak.best = Math.max(streak.best, streak.current);
  }
  return {
    rating,
    model: {
      ...model,
      chars: { ...model.chars, [result.char]: after },
      errorTotals: addCounts(model.errorTotals, errors),
      attempts: model.attempts + 1,
      streak,
    },
  };
}

/** Error types the learner makes most often (at least `minCount` times), most frequent first. */
export function frequentErrors(model: LearnerModel, minCount = 3): StrokeError[] {
  return (Object.entries(model.errorTotals) as [StrokeError, number][])
    .filter(([, n]) => n >= minCount)
    .sort((a, b) => b[1] - a[1])
    .map(([e]) => e);
}

export function scriptProgress(model: LearnerModel, chars: { char: string; script: Script }[], script: Script): { learned: number; total: number } {
  const ofScript = chars.filter((c) => c.script === script);
  return { learned: ofScript.filter((c) => isLearned(model.chars[c.char])).length, total: ofScript.length };
}
