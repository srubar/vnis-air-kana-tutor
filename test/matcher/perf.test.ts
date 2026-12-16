// Speed check: matcher < 10 ms per stroke.
import { describe, expect, it } from "vitest";
import { defaults } from "../../src/core/config.ts";
import { createRng } from "../../src/core/rng.ts";
import { allCharacters } from "../../src/data/kanaStore.ts";
import { analyzeReference, evaluate } from "../../src/matcher/judge.ts";
import { noisy } from "../../src/matcher/variants.ts";

describe("matcher performance", () => {
  it("judges a stroke in well under 10 ms", () => {
    const config = defaults();
    const rng = createRng(1);
    const work = allCharacters("basic").flatMap((c) =>
      c.samples.map((s) => ({ ref: analyzeReference(s, config), drawn: noisy(s, 0.01, rng, 60) })));
    const started = performance.now();
    for (const { ref, drawn } of work) evaluate(ref, drawn, config);
    const perStroke = (performance.now() - started) / work.length;
    console.log(`evaluate: ${perStroke.toFixed(3)} ms per stroke over ${work.length} strokes`);
    expect(perStroke).toBeLessThan(10);
  });
});
