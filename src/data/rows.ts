// Gojūon rows: new kana are introduced a row at a time.
import type { Script } from "../core/types.ts";

export type KanaRow = { id: string; script: Script; label: string; chars: string[] };

const HIRAGANA_ROWS = ["あいうえお", "かきくけこ", "さしすせそ", "たちつてと", "なにぬねの", "はひふへほ", "まみむめも", "やゆよ", "らりるれろ", "わをん"];
const KATAKANA_ROWS = ["アイウエオ", "カキクケコ", "サシスセソ", "タチツテト", "ナニヌネノ", "ハヒフヘホ", "マミムメモ", "ヤユヨ", "ラリルレロ", "ワヲン"];

const toRows = (rows: string[], script: Script): KanaRow[] =>
  rows.map((row) => ({ id: `${script}:${row[0]}`, script, label: `${row[0]}-row`, chars: [...row] }));

/** Hiragana rows first, then katakana, in teaching order. */
export const ROWS: readonly KanaRow[] = [...toRows(HIRAGANA_ROWS, "hiragana"), ...toRows(KATAKANA_ROWS, "katakana")];

export const rowOf = (char: string): KanaRow | undefined => ROWS.find((row) => row.chars.includes(char));
