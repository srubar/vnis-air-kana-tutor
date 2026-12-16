// Synthetic character-level suite: accept rate on sloppy-but-correct drawings and
// per-error-type precision/recall, for both free-mode alignment methods.
import { describe, expect, it } from "vitest";
import { defaults } from "../../src/core/config.ts";
import { allCharacters, getCharacter } from "../../src/data/kanaStore.ts";
import { lookalikesOf } from "../../src/data/lookalikes.ts";
import { runSynthetic, statsTable, type SyntheticReport } from "../../src/matcher/synthetic.ts";
import type { AlignmentMethod } from "../../src/matcher/align.ts";

const characters = allCharacters("basic");
const reports = new Map<string, SyntheticReport>();
const report = (method: AlignmentMethod, strength: number): SyntheticReport => {
  const key = `${method}@${strength}`;
  if (!reports.has(key)) {
    reports.set(key, runSynthetic(characters, defaults(), { method, strength, seed: 20261030, lookalikesOf, lookup: getCharacter }));
  }
  return reports.get(key)!;
};

describe.each(["hungarian", "dp"] as const)("free mode, %s alignment", (method) => {
  it("accepts ≥ 95 % of sloppy but correct drawings at realistic noise", () => {
    const r = report(method, 1);
    console.log(`[${method}] accept rate ${(100 * r.acceptRate).toFixed(1)}% (${r.accepted}/${r.correct}), ${r.outcomes.length} cases in ${r.ms.toFixed(0)} ms`);
    console.table(statsTable(r));
    expect(r.acceptRate).toBeGreaterThanOrEqual(0.95);
  });

  it("rejects most drawings with an injected error", () => {
    const r = report(method, 1);
    for (const s of r.stats) {
      if (s.label === "lookalike") continue;
      expect(s.anyRejected / s.injected, `${s.label} rejected`).toBeGreaterThanOrEqual(0.85);
    }
  });

  it("is reproducible with a fixed seed", () => {
    const again = runSynthetic(characters.slice(0, 10), defaults(), { method, strength: 1, seed: 7, lookalikesOf, lookup: getCharacter });
    const twice = runSynthetic(characters.slice(0, 10), defaults(), { method, strength: 1, seed: 7, lookalikesOf, lookup: getCharacter });
    expect(again.outcomes.map((o) => [...o.labels].join())).toEqual(twice.outcomes.map((o) => [...o.labels].join()));
  });
});
