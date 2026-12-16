// The sweep's per-stroke attacks over every reference stroke of all 92 basic kana (and dakuten).
import { describe, expect, it } from "vitest";
import { defaults } from "../../src/core/config.ts";
import { allCharacters } from "../../src/data/kanaStore.ts";
import { analyzeReference, describe as describeResult } from "../../src/matcher/judge.ts";
import { strokeChecks } from "../../src/matcher/sweepChecks.ts";

describe("sweep variants", () => {
  for (const group of ["basic", "dakuten"] as const) {
    it(`grade every ${group} kana stroke as expected`, () => {
      const config = defaults();
      const wrong: string[] = [];
      let checks = 0;
      for (const character of allCharacters(group)) {
        character.samples.forEach((stroke, s) => {
          for (const c of strokeChecks(analyzeReference(stroke, config), stroke, config)) {
            if (c.expect) checks++;
            if (c.wrong) wrong.push(`${character.char} s${s + 1} ${c.variant} expect ${c.expect}: ${describeResult(c.result)}`);
          }
        });
      }
      console.log(`${group}: ${checks} checks, ${wrong.length} wrong`);
      expect(wrong).toEqual([]);
    });
  }
});
