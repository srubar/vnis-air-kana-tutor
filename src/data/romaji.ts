// Hand-maintained romaji (Hepburn) and script tables for the kana.

const HIRAGANA_ROWS = "あいうえお かきくけこ さしすせそ たちつてと なにぬねの はひふへほ まみむめも や ゆ よ らりるれろ わ を ん";
const KATAKANA_ROWS = "アイウエオ カキクケコ サシスセソ タチツテト ナニヌネノ ハヒフヘホ マミムメモ ヤ ユ ヨ ラリルレロ ワ ヲ ン";

export const HIRAGANA = [...HIRAGANA_ROWS.replace(/ /g, "")].join("");
export const KATAKANA = [...KATAKANA_ROWS.replace(/ /g, "")].join("");

/** Basic hiragana in gojūon order with romaji. Katakana share the romaji by position. */
const ROMAJI_ORDER = [
  "a", "i", "u", "e", "o",
  "ka", "ki", "ku", "ke", "ko",
  "sa", "shi", "su", "se", "so",
  "ta", "chi", "tsu", "te", "to",
  "na", "ni", "nu", "ne", "no",
  "ha", "hi", "fu", "he", "ho",
  "ma", "mi", "mu", "me", "mo",
  "ya", "yu", "yo",
  "ra", "ri", "ru", "re", "ro",
  "wa", "wo", "n",
];

const DAKUTEN_HIRAGANA = "がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ";
const DAKUTEN_KATAKANA = "ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ";
const DAKUTEN_ROMAJI = [
  "ga", "gi", "gu", "ge", "go", "za", "ji", "zu", "ze", "zo", "da", "ji", "zu", "de", "do",
  "ba", "bi", "bu", "be", "bo", "pa", "pi", "pu", "pe", "po",
];
export const DAKUTEN = DAKUTEN_HIRAGANA + DAKUTEN_KATAKANA;

export const ROMAJI: Readonly<Record<string, string>> = (() => {
  const table: Record<string, string> = {};
  [...HIRAGANA].forEach((c, i) => (table[c] = ROMAJI_ORDER[i]));
  [...KATAKANA].forEach((c, i) => (table[c] = ROMAJI_ORDER[i]));
  [...DAKUTEN_HIRAGANA].forEach((c, i) => (table[c] = DAKUTEN_ROMAJI[i]));
  [...DAKUTEN_KATAKANA].forEach((c, i) => (table[c] = DAKUTEN_ROMAJI[i]));
  return table;
})();

export const isHiragana = (char: string): boolean => {
  const cp = char.codePointAt(0) ?? 0;
  return cp >= 0x3041 && cp <= 0x309f;
};
export const isKatakana = (char: string): boolean => {
  const cp = char.codePointAt(0) ?? 0;
  return cp >= 0x30a0 && cp <= 0x30ff;
};
