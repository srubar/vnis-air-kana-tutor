// FSRS scheduling via ts-fsrs. Cards are stored with ISO date strings so the learner model
// stays plain JSON (IndexedDB, export files).
import { createEmptyCard, fsrs, Rating, State, type Card, type Grade } from "ts-fsrs";

export { Rating, State };
export type { Grade };

export type StoredCard = Omit<Card, "due" | "last_review"> & { due: string; last_review?: string };

const scheduler = fsrs({ enable_fuzz: false });

const toStored = (card: Card): StoredCard => ({
  ...card,
  due: card.due.toISOString(),
  last_review: card.last_review ? card.last_review.toISOString() : undefined,
});

const toCard = (stored: StoredCard): Card => ({
  ...stored,
  due: new Date(stored.due),
  last_review: stored.last_review ? new Date(stored.last_review) : undefined,
});

export function newCard(nowMs: number): StoredCard {
  return toStored(createEmptyCard(new Date(nowMs)));
}

export function review(card: StoredCard, rating: Grade, nowMs: number): StoredCard {
  return toStored(scheduler.next(toCard(card), new Date(nowMs), rating).card);
}

export const isDue = (card: StoredCard, nowMs: number): boolean => card.state !== State.New && Date.parse(card.due) <= nowMs;

/** Probability of recall now (0..1); 0 for a new card. */
export function retrievability(card: StoredCard, nowMs: number): number {
  if (card.state === State.New) return 0;
  return scheduler.get_retrievability(toCard(card), new Date(nowMs), false);
}

export const RATING_NAMES: Record<Grade, string> = {
  [Rating.Again]: "Again",
  [Rating.Hard]: "Hard",
  [Rating.Good]: "Good",
  [Rating.Easy]: "Easy",
};
