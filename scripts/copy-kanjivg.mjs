// One-off: copies the KanjiVG SVGs this project uses out of a full KanjiVG checkout into data/kanjivg,
// so `npm run build-kana` is reproducible from the repo alone.
// Usage: node scripts/copy-kanjivg.mjs <path/to/kanjivg/svg-dir>
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = process.argv[2];
if (!source) {
  console.error("Usage: node scripts/copy-kanjivg.mjs <path/to/kanjivg/svg-dir>");
  process.exit(1);
}
const target = join(root, "data", "kanjivg");

// Basic kana (46 + 46), dakuten/handakuten kana (later extension; also used by matcher tests)
// and the kanji the matcher tests draw.
const HIRAGANA = "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん";
const KATAKANA = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン";
const DAKUTEN = "がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ";
const TEST_KANJI = "一二十人大木月我腦土九也力心";

mkdirSync(target, { recursive: true });
let copied = 0;
const missing = [];
for (const char of HIRAGANA + KATAKANA + DAKUTEN + TEST_KANJI) {
  const name = char.codePointAt(0).toString(16).padStart(5, "0") + ".svg";
  const from = join(source, name);
  if (!existsSync(from)) {
    missing.push(char);
    continue;
  }
  copyFileSync(from, join(target, name));
  copied++;
}
const licence = join(source, "..", "COPYING");
if (existsSync(licence)) copyFileSync(licence, join(target, "COPYING"));
console.log(`copy-kanjivg: ${copied} SVGs copied to ${target}` + (missing.length ? `, missing: ${missing.join("")}` : ""));
