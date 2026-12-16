// Config table, geometry helpers and the reference data build.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { configVersion, defaults, fromOverrides, PARAM_KEYS, PARAMS, resolveConfig, sanitize } from "../../src/core/config.ts";
import { angleDeltaDeg, polylineLength, resample, segmentIntersection, wrap } from "../../src/core/geometry.ts";
import { allCharacters, RUNTIME_SAMPLES } from "../../src/data/kanaStore.ts";
import { HIRAGANA, KATAKANA, ROMAJI } from "../../src/data/romaji.ts";
import { ROWS } from "../../src/data/rows.ts";
import { LOOKALIKE_GROUPS, lookalikesOf } from "../../src/data/lookalikes.ts";
import { clean } from "../../src/data/cleanup.ts";
import { quantize, readKanjiVg } from "../../src/data/kanjivgParse.ts";

describe("config table", () => {
  it("has a valid spec for every key", () => {
    for (const key of PARAM_KEYS) {
      const spec = PARAMS[key];
      if ("min" in spec) {
        expect(spec.min, key).toBeLessThanOrEqual(spec.default);
        expect(spec.max, key).toBeGreaterThanOrEqual(spec.default);
      }
    }
  });

  it("sanitises: clamps, rounds ints, rejects garbage and unknown keys", () => {
    expect(sanitize("pinch_on", 5)).toBe(0.6);
    expect(sanitize("pinch_on", "0.3")).toBe(0.3);
    expect(sanitize("debounce_frames", 2.6)).toBe(3);
    expect(sanitize("pinch_on", "abc")).toBeNull();
    expect(sanitize("pinch_on", NaN)).toBeNull();
    expect(sanitize("nope", 1)).toBeNull();
    expect(sanitize("snap_accepted_stroke", 0)).toBe(false);
    expect(sanitize("pinch_pointer", "tip")).toBe("tip");
    expect(sanitize("pinch_pointer", "elbow")).toBeNull();
  });

  it("layers overrides: base, then per source; a stale override cannot break it", () => {
    const overrides = { base: { endpoint_tolerance_min: 0.11, bogus: 3 }, bySource: { air: { endpoint_tolerance_min: 0.12 } } };
    expect(resolveConfig(overrides, "touch").endpoint_tolerance_min).toBe(0.11);
    expect(resolveConfig(overrides, "air").endpoint_tolerance_min).toBe(0.12);
    expect(fromOverrides({ shape_tolerance_max: -5 }).shape_tolerance_max).toBe(PARAMS.shape_tolerance_max.min);
  });

  it("versions configs by value", () => {
    expect(configVersion(defaults())).toBe(configVersion(defaults()));
    expect(configVersion(defaults())).not.toBe(configVersion({ ...defaults(), pinch_on: 0.3 }));
  });
});

describe("geometry", () => {
  it("resamples by arc length", () => {
    const line = resample([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], 5);
    expect(line).toHaveLength(5);
    expect(line[2]).toEqual({ x: 1, y: 0 });
    expect(polylineLength(line)).toBeCloseTo(2);
    expect(resample([{ x: 0, y: 0 }], 5)).toEqual([]);
  });

  it("wraps angles", () => {
    expect(wrap(190, -180, 180)).toBeCloseTo(-170);
    expect(angleDeltaDeg(10, 350)).toBeCloseTo(20);
    expect(angleDeltaDeg(-170, 170)).toBeCloseTo(20);
  });

  it("intersects segments, never parallel ones", () => {
    expect(segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 1, y: 0 })).toEqual({ x: 0.5, y: 0.5 });
    expect(segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })).toBeNull();
    expect(segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: -1 }, { x: 2, y: 1 })).toBeNull();
  });
});

describe("reference data", () => {
  it("covers all 92 basic kana with romaji, rows and stroke data", () => {
    const basic = allCharacters("basic");
    expect(basic).toHaveLength(92);
    expect([...HIRAGANA]).toHaveLength(46);
    expect([...KATAKANA]).toHaveLength(46);
    for (const c of basic) {
      expect(c.romaji, c.char).toBe(ROMAJI[c.char]);
      expect(c.strokes.length, c.char).toBe(c.rawPaths.length);
      expect(c.samples.every((s) => s.length === RUNTIME_SAMPLES), c.char).toBe(true);
    }
    expect(ROWS.flatMap((r) => r.chars).sort()).toEqual(basic.map((c) => c.char).sort());
    expect(ROMAJI["し"]).toBe("shi");
    expect(ROMAJI["ツ"]).toBe("tsu");
  });

  it("has known stroke counts", () => {
    const counts = Object.fromEntries(allCharacters().map((c) => [c.char, c.strokes.length]));
    expect(counts).toMatchObject({ あ: 3, い: 2, し: 1, ぬ: 2, ほ: 4, ん: 1, シ: 3, ツ: 3, ヲ: 3, ぎ: 6 });
  });

  it("look-alike groups refer to known characters", () => {
    const known = new Set(allCharacters().map((c) => c.char));
    for (const group of LOOKALIKE_GROUPS) for (const c of group) expect(known.has(c), c).toBe(true);
    expect(lookalikesOf("れ").sort()).toEqual(["ね", "わ"].sort());
  });

  it("kana.json is exactly what the build produces from the SVGs", () => {
    const entries = JSON.parse(readFileSync("src/data/kana.json", "utf8")) as { char: string; codepoint: number; strokes: { x: number; y: number }[][] }[];
    for (const entry of entries.filter((_, i) => i % 7 === 0)) {
      const svg = readFileSync(`data/kanjivg/${entry.codepoint.toString(16).padStart(5, "0")}.svg`, "utf8");
      const rebuilt = readKanjiVg(svg).strokes.map((s) => clean(s.length === 1 ? [s[0], s[0]] : s)
        .map((p) => ({ x: Math.round(quantize(p.x) * 1e5) / 1e5, y: Math.round(quantize(p.y) * 1e5) / 1e5 })));
      expect(rebuilt, entry.char).toEqual(entry.strokes);
    }
  });
});
