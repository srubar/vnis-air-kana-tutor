// Runtime access to the reference data: every stroke resampled to 48 points evenly
// spaced along its length, so consumers see fixed-size strokes and straight runs stay straight.
import kanaJson from "./kana.json";
import type { KanaEntry, Vec2 } from "../core/types.ts";
import { resample } from "../core/geometry.ts";

export const RUNTIME_SAMPLES = 48;

export type KanaCharacter = KanaEntry & {
  /** Strokes resampled to RUNTIME_SAMPLES points (what the matcher and hints use). */
  samples: Vec2[][];
};

const entries = kanaJson as KanaEntry[];

export function toCharacter(entry: KanaEntry): KanaCharacter {
  return {
    ...entry,
    samples: entry.strokes.map((stroke) => {
      const resampled = resample(stroke, RUNTIME_SAMPLES);
      return resampled.length > 0 ? resampled : stroke.slice();
    }),
  };
}

const byChar = new Map<string, KanaCharacter>(entries.map((e) => [e.char, toCharacter(e)]));

export function getCharacter(char: string): KanaCharacter | undefined {
  return byChar.get(char);
}

export function requireCharacter(char: string): KanaCharacter {
  const found = byChar.get(char);
  if (!found) throw new Error(`No reference data for ${char}`);
  return found;
}

/** All characters, optionally limited to a group (the app teaches "basic"). */
export function allCharacters(group?: KanaEntry["group"]): KanaCharacter[] {
  return [...byChar.values()].filter((c) => !group || c.group === group);
}

/** Registers extra characters (test kanji) so tests and the sweep can load them like kana. */
export function registerCharacters(extra: KanaEntry[]): void {
  for (const entry of extra) byChar.set(entry.char, toCharacter(entry));
}
