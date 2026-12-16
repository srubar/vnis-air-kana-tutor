// Builds src/data/kana.json (and test/data/kanjivg-extra.json) from the KanjiVG SVGs in data/kanjivg:
// parse paths in document order (= stroke order), flatten, normalise to the unit square,
// clean every stroke, quantize to 8 bits.
// Run: npm run build-kana. The output is committed; it is CC BY-SA 3.0 like KanjiVG.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { clean, CleanupStats } from "../src/data/cleanup.ts";
import { quantize, readKanjiVg } from "../src/data/kanjivgParse.ts";
import { DAKUTEN, HIRAGANA, KATAKANA, ROMAJI, isHiragana } from "../src/data/romaji.ts";
import type { KanaEntry, Vec2 } from "../src/core/types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const svgDir = join(root, "data", "kanjivg");
/** Kanji drawn by the matcher tests (test data only, never shown in the app). */
const TEST_KANJI = "一二十人大木月我腦土九也力心";

const round = (v: number): number => Math.round(v * 100000) / 100000;

function entryFor(char: string, group: KanaEntry["group"], stats: CleanupStats): KanaEntry | null {
  const codepoint = char.codePointAt(0)!;
  const file = join(svgDir, codepoint.toString(16).padStart(5, "0") + ".svg");
  if (!existsSync(file)) {
    console.warn(`build-kana: missing ${file} (${char})`);
    return null;
  }
  const { strokes, rawPaths } = readKanjiVg(readFileSync(file, "utf8"));
  const cleaned: Vec2[][] = strokes.map((stroke) => {
    const input = stroke.length === 1 ? [stroke[0], stroke[0]] : stroke;
    return clean(input, stats).map((p) => ({ x: round(quantize(p.x)), y: round(quantize(p.y)) }));
  });
  return {
    char,
    codepoint,
    script: isHiragana(char) ? "hiragana" : "katakana",
    romaji: ROMAJI[char] ?? "",
    group,
    strokes: cleaned,
    rawPaths,
  };
}

function build(chars: string, group: KanaEntry["group"], stats: CleanupStats): KanaEntry[] {
  return [...chars].map((c) => entryFor(c, group, stats)).filter((e): e is KanaEntry => e !== null);
}

const stats = new CleanupStats();
const kana = [...build(HIRAGANA + KATAKANA, "basic", stats), ...build(DAKUTEN, "dakuten", stats)];
const kanaPath = join(root, "src", "data", "kana.json");
writeFileSync(kanaPath, JSON.stringify(kana) + "\n");
console.log(`build-kana: ${kana.length} characters (${kana.filter((k) => k.group === "basic").length} basic) -> ${kanaPath}`);
console.log(`cleanup: ${stats.describe()}`);

const extraStats = new CleanupStats();
const extra = build(TEST_KANJI, "kanji", extraStats);
const extraPath = join(root, "test", "data", "kanjivg-extra.json");
mkdirSync(dirname(extraPath), { recursive: true });
writeFileSync(extraPath, JSON.stringify(extra) + "\n");
console.log(`build-kana: ${extra.length} test kanji -> ${extraPath} (${extraStats.describe()})`);
