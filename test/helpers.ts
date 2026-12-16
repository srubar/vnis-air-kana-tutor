// Shared test helpers: reference strokes (kana + the test kanji), default config.
import extra from "./data/kanjivg-extra.json";
import type { KanaEntry, Vec2 } from "../src/core/types.ts";
import { defaults, type Config } from "../src/core/config.ts";
import { registerCharacters, requireCharacter } from "../src/data/kanaStore.ts";
import { analyzeReference, evaluate, type ReferenceAnalysis, type Verdict } from "../src/matcher/judge.ts";

registerCharacters(extra as KanaEntry[]);

export const stroke = (char: string, index: number): Vec2[] => requireCharacter(char).samples[index];
export const analysis = (char: string, index: number, config: Config = defaults()): ReferenceAnalysis =>
  analyzeReference(stroke(char, index), config);
export const verdict = (reference: ReferenceAnalysis, user: Vec2[], config: Config = defaults()): Verdict =>
  evaluate(reference, user, config).verdict;
export const chord = (reference: ReferenceAnalysis): Vec2[] => [reference.points[0], reference.points[reference.points.length - 1]];
export const shift = (points: Vec2[], dx: number, dy: number): Vec2[] => points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
