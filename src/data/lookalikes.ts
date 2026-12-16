// Hand-maintained look-alike groups. The tutor drills them together once both are learned,
// and the free-mode confusion check scores a drawing against its group.

export const LOOKALIKE_GROUPS: readonly string[][] = [
  ["シ", "ツ"],
  ["ソ", "ン"],
  ["ぬ", "め"],
  ["わ", "れ", "ね"],
  ["は", "ほ"],
  ["る", "ろ"],
  ["ク", "ケ", "タ"],
  ["コ", "ユ"],
  ["ウ", "ワ", "フ"],
  ["チ", "テ"],
  ["さ", "ち"],
  ["い", "り"],
  ["あ", "お"],
  ["ヌ", "ス"],
  ["き", "さ"],
  ["か", "カ"],
  ["り", "リ"],
  ["ノ", "メ"],
  ["ナ", "メ"],
  ["ま", "も"],
  ["こ", "に"],
];

/** Every other character that looks like `char` (union of its groups). */
export function lookalikesOf(char: string): string[] {
  const result = new Set<string>();
  for (const group of LOOKALIKE_GROUPS) {
    if (group.includes(char)) group.forEach((c) => c !== char && result.add(c));
  }
  return [...result];
}
