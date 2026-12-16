// Matcher calibration sweep. For every
// reference stroke it prints the analysis (corners with depth, bulge) and, on request, runs the shared
// attack/sloppiness variants and the recorded fixtures through the judge, marking every wrong verdict
// with "!!". --free runs the character-level synthetic suite and prints per-error precision/recall.
//
//   npm run sweep -- [chars|--all] [--set key=val]* [--variants] [--fixtures] [--free]
//                    [--method hungarian|dp|both] [--strength 1] [--min-bulge 0.08] [--corner-depths] [--csv]
// Examples:
//   npm run sweep -- --all --variants --fixtures
//   npm run sweep -- くしつ --set bend_min_depth=0.16 --variants
//   npm run sweep -- --all --free --method both
import extra from "../test/data/kanjivg-extra.json";
import { fromOverrides } from "../src/core/config.ts";
import type { KanaEntry } from "../src/core/types.ts";
import { allCharacters, getCharacter, registerCharacters, requireCharacter, type KanaCharacter } from "../src/data/kanaStore.ts";
import { lookalikesOf } from "../src/data/lookalikes.ts";
import { analyzeReference, describe as describeResult, evaluate, requiredCorners, type ReferenceAnalysis, type StrokeCorner } from "../src/matcher/judge.ts";
import { strokeChecks } from "../src/matcher/sweepChecks.ts";
import { runSynthetic, statsTable } from "../src/matcher/synthetic.ts";
import type { AlignmentMethod } from "../src/matcher/align.ts";
import { STROKE_FIXTURES, fixtureDrawing, fixtureMatches } from "../test/fixtures/strokes.ts";

registerCharacters(extra as KanaEntry[]);

const args = process.argv.slice(2);
let characters = "";
const overrides: Record<string, string> = {};
let runVariants = false;
let runFixtures = false;
let runFree = false;
let methods: AlignmentMethod[] = ["hungarian"];
let strength = 1;
let minBulge = -1;
let cornerDepths = false;
let csv = false;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  switch (arg) {
    case "--all":
      characters += allCharacters("basic").map((c) => c.char).join("");
      break;
    case "--set": {
      const [key, value] = args[++i].split("=");
      overrides[key] = value;
      break;
    }
    case "--variants":
      runVariants = true;
      break;
    case "--fixtures":
      runFixtures = true;
      break;
    case "--free":
      runFree = true;
      break;
    case "--method": {
      const m = args[++i];
      methods = m === "both" ? ["hungarian", "dp"] : [m as AlignmentMethod];
      break;
    }
    case "--strength":
      strength = Number(args[++i]);
      break;
    case "--min-bulge":
      minBulge = Number(args[++i]);
      break;
    case "--corner-depths":
      cornerDepths = true;
      break;
    case "--csv":
      csv = true;
      break;
    default:
      characters += arg;
  }
}
const config = fromOverrides(overrides);
if (Object.keys(overrides).length) console.log(`config overrides: ${JSON.stringify(overrides)}`);

let checks = 0;
let failures = 0;
const bulges: { label: string; depth: number; fraction: number; length: number }[] = [];
const corners: { label: string; corner: StrokeCorner }[] = [];

function printAnalysis(label: string, r: ReferenceAnalysis): void {
  let line = `${label.padEnd(12)} len=${r.length.toFixed(2)}${r.isLoop ? " LOOP" : ""} bulge=${r.bulgeDepth.toFixed(3)}@${r.bulgeFraction.toFixed(2)}`;
  for (const c of r.corners) {
    line += ` [f=${c.fraction.toFixed(2)} turn=${c.turnDeg.toFixed(0)} depth=${c.depth.toFixed(3)} ${c.required ? "REQ" : "opt"}]`;
  }
  console.log(line);
}

const selected: KanaCharacter[] = [...new Set([...characters])].map(getCharacter).filter((c): c is KanaCharacter => c !== undefined);

for (const character of selected) {
  character.samples.forEach((stroke, s) => {
    const reference = analyzeReference(stroke, config);
    const label = `${character.char} s${s + 1}`;
    if (minBulge < 0 && !cornerDepths && !runFree) printAnalysis(label, reference);
    if (runVariants) {
      for (const c of strokeChecks(reference, stroke, config)) {
        if (c.expect) checks++;
        if (c.wrong) failures++;
        if (csv) console.log([label, c.variant, c.expect, c.result.verdict, c.wrong ? "!!" : ""].join(";"));
        else console.log(`    ${c.wrong ? "!!" : "  "} ${c.variant.padEnd(28)} ${c.expect.padEnd(5)} ${describeResult(c.result)}`);
      }
    }
    for (const corner of reference.corners) corners.push({ label, corner });
    if (requiredCorners(reference).length === 0 && !reference.isLoop) {
      bulges.push({ label, depth: reference.bulgeDepth, fraction: reference.bulgeFraction, length: reference.length });
    }
  });
}

if (cornerDepths) {
  corners.sort((a, b) => a.corner.depth - b.corner.depth);
  console.log(`\n== corner candidates by depth (required at corner_min_depth=${config.corner_min_depth.toFixed(3)}) ==`);
  for (const { label, corner } of corners) {
    console.log(`${label.padEnd(12)} depth=${corner.depth.toFixed(3)} turn=${corner.turnDeg.toFixed(0).padStart(4)} frac=${corner.fraction.toFixed(2)} ${corner.required ? "REQUIRED" : "optional"}`);
  }
}
if (minBulge >= 0) {
  bulges.sort((a, b) => b.depth - a.depth);
  console.log(`\n== strokes without required corners, bulge >= ${minBulge.toFixed(3)} (checked at bend_min_depth=${config.bend_min_depth.toFixed(3)}) ==`);
  for (const b of bulges) {
    if (b.depth < minBulge) break;
    console.log(`${b.label.padEnd(12)} bulge=${b.depth.toFixed(3)} @${b.fraction.toFixed(2)} len=${b.length.toFixed(2)} ${b.depth >= config.bend_min_depth ? "CHECKED" : "free"}`);
  }
}
if (runFixtures) {
  console.log("\n== fixtures ==");
  for (const fixture of STROKE_FIXTURES) {
    const median = requireCharacter(fixture.character).samples[fixture.stroke];
    const result = evaluate(analyzeReference(median, config), fixtureDrawing(fixture, median), config);
    const wrong = !fixtureMatches(fixture, result.verdict);
    checks++;
    if (wrong) failures++;
    console.log(`${wrong ? "!!" : "  "} ${fixture.name.padEnd(70)} expect ${String(fixture.expect).padEnd(12)} -> ${describeResult(result)}`);
  }
}
if (runFree) {
  for (const method of methods) {
    const report = runSynthetic(selected.filter((c) => c.group === "basic"), config, { method, strength, seed: 20261030, lookalikesOf, lookup: getCharacter });
    console.log(`\n== free mode, ${method}, strength ${strength}: accept ${(100 * report.acceptRate).toFixed(1)}% (${report.accepted}/${report.correct}), ${report.ms.toFixed(0)} ms ==`);
    console.table(statsTable(report));
  }
}
if (runVariants || runFixtures) console.log(`\n${checks} checks, ${failures} wrong verdicts (!!)`);
process.exit(failures > 0 ? 1 : 0);
