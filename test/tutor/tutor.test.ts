// Tutor logic: rating mapping, hint tiers, learner model, curriculum, item selection.
import { describe, expect, it } from "vitest";
import { defaults } from "../../src/core/config.ts";
import { createRng } from "../../src/core/rng.ts";
import type { AttemptResult } from "../../src/core/types.ts";
import { tierFor } from "../../src/tutor/hints.ts";
import { ratingFor } from "../../src/tutor/rating.ts";
import { Rating } from "../../src/tutor/scheduler.ts";
import { applyAttempt, emptyModel, frequentErrors, isLearned, type LearnerModel } from "../../src/tutor/learnerModel.ts";
import { newCandidates, unlockedRows } from "../../src/tutor/curriculum.ts";
import { selectNext, type SelectionContext } from "../../src/tutor/selectNext.ts";
import { attemptFeedback, placementMessage } from "../../src/tutor/feedback.ts";
import { promptFor } from "../../src/tutor/prompt.ts";

const attempt = (over: Partial<AttemptResult> = {}): AttemptResult => ({
  char: "あ", mode: "guided", source: "touch", passed: true, score: 1, misses: 0, hintsUsed: 0, strokes: [], maxHintTier: 1, durationMs: 4000, ...over,
});

describe("rating mapping", () => {
  const c = defaults();
  it.each([
    ["failed", attempt({ passed: false }), 3, Rating.Again],
    ["gave up", attempt({ passed: false, gaveUp: true }), 3, Rating.Again],
    ["too many misses (4-stroke allows 2)", attempt({ misses: 3 }), 4, Rating.Again],
    ["1-stroke forgives one miss", attempt({ misses: 1, maxHintTier: 2 }), 1, Rating.Hard],
    ["misses within budget", attempt({ misses: 2, maxHintTier: 3 }), 4, Rating.Hard],
    ["marker hint", attempt({ maxHintTier: 3, hintsUsed: 1 }), 3, Rating.Hard],
    ["faint outline only", attempt({ maxHintTier: 2, hintsUsed: 1 }), 3, Rating.Good],
    ["clean but slow", attempt({ durationMs: 30_000 }), 3, Rating.Good],
    ["clean and fast", attempt({ durationMs: 4000 }), 3, Rating.Easy],
  ])("%s", (_name, result, strokes, expected) => {
    expect(ratingFor(result, strokes, c)).toBe(expected);
  });
});

describe("hint tiers", () => {
  it("escalate with misses on the current stroke", () => {
    const c = defaults();
    expect([0, 1, 2, 3, 4, 5, 9].map((m) => tierFor(m, c))).toEqual([1, 2, 3, 4, 4, 5, 5]);
    expect(tierFor(0, { ...c, outline_after_misses: 0 })).toBe(2);
  });
});

describe("learner model", () => {
  it("applies an attempt: card scheduled, counts and streak updated", () => {
    const now = Date.UTC(2026, 9, 30, 12);
    const { model, rating } = applyAttempt(emptyModel(), attempt({ strokes: [{ refIndex: 0, drawnIndex: 0, errors: ["reversed"], cost: 1 }], misses: 1 }), 3, now, defaults());
    expect(rating).toBe(Rating.Hard);
    const s = model.chars["あ"];
    expect(s.attempts).toBe(1);
    expect(s.passes).toBe(1);
    expect(s.errorCounts.reversed).toBe(1);
    expect(Date.parse(s.card.due)).toBeGreaterThan(now);
    expect(model.streak.current).toBe(1);
    const next = applyAttempt(model, attempt(), 3, now + 86_400_000, defaults()).model;
    expect(next.streak.current).toBe(2);
    expect(isLearned(next.chars["あ"])).toBe(true);
  });

  it("finds frequent error types", () => {
    let model = emptyModel();
    for (let i = 0; i < 4; i++) {
      model = applyAttempt(model, attempt({ passed: false, strokes: [{ refIndex: 0, drawnIndex: 0, errors: ["reversed"], cost: 1 }] }), 3, 1e12 + i, defaults()).model;
    }
    expect(frequentErrors(model)).toEqual(["reversed"]);
  });
});

describe("prompt kind", () => {
  it("copies while a character is new or unlearned, recalls once learned", () => {
    const now = 1e12;
    expect(promptFor(undefined, "recall")).toBe("copy");
    const failed = applyAttempt(emptyModel(), attempt({ passed: false }), 3, now, defaults()).model;
    expect(promptFor(failed.chars["あ"], "recall")).toBe("copy");
    const passed = applyAttempt(emptyModel(), attempt(), 3, now, defaults()).model;
    expect(promptFor(passed.chars["あ"], "recall")).toBe("recall");
    expect(promptFor(passed.chars["あ"], "copy")).toBe("copy");
  });

  it("always recalls in review and challenge sessions, even unseen characters", () => {
    expect(promptFor(undefined, "recall", "free")).toBe("recall");
    expect(promptFor(undefined, "recall", "challenge")).toBe("recall");
    expect(promptFor(undefined, "recall", "guided")).toBe("copy");
    expect(promptFor(undefined, "copy", "challenge")).toBe("copy");
  });
});

function learned(chars: string, now: number): LearnerModel {
  let model = emptyModel();
  for (const ch of chars) model = applyAttempt(model, attempt({ char: ch }), 3, now - 60_000, defaults()).model;
  return model;
}

describe("curriculum", () => {
  it("unlocks the next row when the current one is mostly passed", () => {
    const now = 1.8e12;
    const rows = { ...defaults(), new_order: "rows" as const };
    expect(unlockedRows(emptyModel(), rows, ["hiragana"]).map((r) => r.label)).toEqual(["あ-row"]);
    expect(newCandidates(emptyModel(), rows, ["hiragana"])).toEqual([..."あいうえお"]);
    const unlocked = unlockedRows(learned("あいうえ", now), rows, ["hiragana"]);
    expect(unlocked.map((r) => r.label)).toEqual(["あ-row", "か-row"]);
    expect(newCandidates(learned("あいうえ", now), rows, ["hiragana"])).toEqual([..."おかきくけこ"]);
  });
});

describe("selectNext", () => {
  const ctx = (over: Partial<SelectionContext> = {}): SelectionContext => ({
    now: 1.8e12, config: defaults(), scripts: ["hiragana", "katakana"], recent: [], introducedThisSession: 0, rng: createRng(1), ...over,
  });

  it("introduces new characters in gojūon order on an empty model (rows order)", () => {
    expect(selectNext(emptyModel(), ctx({ config: { ...defaults(), new_order: "rows" } }))).toEqual({ char: "あ", reason: "new" });
  });

  it("introduces a random new character of the enabled script by default", () => {
    const picks = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const pick = selectNext(emptyModel(), ctx({ scripts: ["katakana"], rng: createRng(seed) }))!;
      expect(pick.reason).toBe("new");
      expect(pick.char).toMatch(/^[\u30a0-\u30ff]$/);
      picks.add(pick.char);
    }
    expect(picks.size).toBeGreaterThan(5);
    expect([...picks].every((c) => "アイウエオ".includes(c))).toBe(false);
  });

  it("prefers due reviews", () => {
    const model = learned("あい", 1.8e12);
    const later = ctx({ now: 1.8e12 + 30 * 86_400_000 });
    expect(selectNext(model, later)?.reason).toBe("due");
  });

  it("drills a learned look-alike partner right after its pair", () => {
    const now = 1.8e12;
    const model = learned("ぬめ", now);
    expect(selectNext(model, ctx({ now, recent: ["ぬ"] }))).toEqual({ char: "め", reason: "lookalike" });
  });

  it("returns to recently struggled characters with frequent error types before new ones", () => {
    const now = 1.8e12;
    let model = learned("あいう", now);
    for (let i = 0; i < 3; i++) {
      model = applyAttempt(model, attempt({ char: "い", passed: false, strokes: [{ refIndex: 0, drawnIndex: 0, errors: ["direction"], cost: 1 }] }), 2, now - 1000 + i, defaults()).model;
    }
    expect(selectNext(model, ctx({ now, recent: ["う"] }))).toEqual({ char: "い", reason: "weakness" });
  });

  it("random order (evaluation control arm) picks among seen and next-new characters", () => {
    const now = 1.8e12;
    const model = learned("あいう", now);
    const config = { ...defaults(), selection: "random" as const, new_order: "rows" as const };
    const picks = new Set(Array.from({ length: 40 }, (_, i) => selectNext(model, ctx({ now, config, rng: createRng(i), recent: ["あ"] }))!.char));
    expect([...picks].sort()).toEqual(["い", "う", "え"]);
  });

  it("stops introducing new characters after new_per_session", () => {
    const now = 1.8e12;
    const model = learned("あ", now);
    const pick = selectNext(model, ctx({ now, recent: ["お"], introducedThisSession: defaults().new_per_session }));
    expect(pick?.reason).toBe("practice");
  });
});

describe("feedback", () => {
  it("is generated from the structured result", () => {
    const messages = attemptFeedback(attempt({
      mode: "free", passed: false, confusedWith: "ツ",
      strokes: [{ refIndex: 1, drawnIndex: 1, errors: ["reversed"], cost: 4 }],
    }), "シ");
    expect(messages[0].text).toContain("looks like ツ");
    expect(messages[1].text).toContain("Stroke 2 goes the other way");
    expect(placementMessage({ scale: 0.5, dx: -0.2, dy: 0 })).toContain("too small, too far left");
  });
});
