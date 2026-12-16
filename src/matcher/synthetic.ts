// Synthetic character-level test set: sloppy but correct drawings and drawings with one
// deliberately introduced error, with per-error-type precision/recall. Shared by the Vitest suite and
// scripts/sweep.ts. Fixed seeds make every run reproducible.
import type { StrokeError, Vec2 } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { createRng, type Rng } from "../core/rng.ts";
import { centroid, polylineLength } from "../core/geometry.ts";
import { gradeFree, type FreeResult, type ReferenceCharacter } from "./free.ts";
import type { AlignmentMethod } from "./align.ts";
import { analyzeCharacter } from "./reference.ts";
import { requiredCorners, SHORT_STROKE_MAX_LEN } from "./judge.ts";
import * as v from "./variants.ts";

export type InjectedError = Exclude<StrokeError, "shape"> | "lookalike" | "none";

export type SyntheticCase = { char: string; injected: InjectedError; drawing: Vec2[][]; lookalike?: string; note: string };

type Lookup = (char: string) => ReferenceCharacter | undefined;

/** Builds the cases for one character. `strength` scales the sloppiness of every drawing. */
export function casesFor(reference: ReferenceCharacter, config: Config, rng: Rng, strength: number, lookalikes: string[], lookup: Lookup): SyntheticCase[] {
  const strokes = reference.samples;
  const n = strokes.length;
  const sloppy = (drawing: Vec2[][]): Vec2[][] => v.sloppyCharacter(drawing, rng, strength);
  const analyses = analyzeCharacter(reference.char, strokes, config);
  const isLong = (i: number): boolean => analyses[i].length >= SHORT_STROKE_MAX_LEN;
  const cases: SyntheticCase[] = [];
  const add = (injected: InjectedError, drawing: Vec2[][], note: string, lookalike?: string): void => {
    cases.push({ char: reference.char, injected, drawing, note, lookalike });
  };

  for (let k = 0; k < 3; k++) add("none", sloppy(strokes), `correct #${k + 1}`);
  if (n >= 2) {
    const i = rng.int(n - 1);
    add("order", sloppy(v.swapStrokes(strokes, i, i + 1)), `swap s${i + 1}/s${i + 2}`);
    add("missing", sloppy(v.dropStroke(strokes, rng.int(n))), "drop one");
    const m = rng.int(n - 1);
    add("merged", sloppy(v.mergeStrokes(strokes, m)), `merge s${m + 1}+s${m + 2}`);
  }
  const longOnes = strokes.map((_, i) => i).filter(isLong);
  if (longOnes.length > 0) {
    const r = rng.pick(longOnes);
    add("reversed", sloppy(v.reverseStroke(strokes, r)), `reverse s${r + 1}`);
    const s = rng.pick(longOnes);
    if (polylineLength(strokes[s]) >= 0.3) add("split", sloppy(v.splitStroke(strokes, s, rng.range(0.35, 0.65))), `split s${s + 1}`);
  }
  // An extra stray stroke: a short line somewhere off the character.
  const cx = rng.range(0.15, 0.85);
  const cy = rng.range(0.15, 0.85);
  add("extra", sloppy([...strokes, [{ x: cx, y: cy }, { x: cx + rng.range(-0.25, 0.25), y: cy + rng.range(0.1, 0.25) }]]), "extra stray stroke");
  // Right shape, drawn too small and off-centre.
  const pivot = centroid(strokes.flat());
  const factor = rng.range(0.5, 0.65);
  // Sloppy first, then shrunk: a learner drawing small is sloppy relative to their own drawing.
  const placement = { scaleX: factor, scaleY: factor, dx: rng.range(-0.15, 0.15), dy: rng.range(-0.15, 0.15) };
  add("placement", sloppy(strokes).map((s) => v.affine(s, placement, pivot)), `scaled ${factor.toFixed(2)}`);
  // A required bend drawn straight.
  const bent = analyses.map((a, i) => ({ a, i })).filter(({ a }) => requiredCorners(a).length > 0);
  if (bent.length > 0) {
    const { a, i } = rng.pick(bent);
    const corner = requiredCorners(a)[0];
    add("missingBend", sloppy(strokes.map((s, k) => (k === i ? v.cornerRemoved(s, corner.fraction) : s))), `corner removed s${i + 1}`);
  }
  for (const other of lookalikes) {
    const ref = lookup(other);
    if (ref) add("lookalike", sloppy(ref.samples), `drew ${other}`, other);
  }
  return cases;
}

export type CaseOutcome = { case: SyntheticCase; result: FreeResult; labels: Set<string> };

export type ErrorStats = { label: string; injected: number; reported: number; truePositive: number; anyRejected: number; topLabels: string };

export type SyntheticReport = {
  method: AlignmentMethod;
  strength: number;
  correct: number;
  accepted: number;
  acceptRate: number;
  stats: ErrorStats[];
  outcomes: CaseOutcome[];
  ms: number;
};

/** Labels an outcome is judged on: the error types it reports, plus "lookalike" for a confusion hit. */
function labelsOf(result: FreeResult, c: SyntheticCase): Set<string> {
  const labels = new Set<string>(result.strokes.flatMap((s) => s.errors));
  if (c.lookalike && result.confusedWith === c.lookalike) labels.add("lookalike");
  return labels;
}

export function runSynthetic(characters: ReferenceCharacter[], config: Config, options: {
  method: AlignmentMethod; strength: number; seed: number; lookalikesOf: (char: string) => string[]; lookup: Lookup;
}): SyntheticReport {
  const started = performance.now();
  const rng = createRng(options.seed);
  const outcomes: CaseOutcome[] = [];
  for (const reference of characters) {
    const lookalikes = options.lookalikesOf(reference.char);
    for (const c of casesFor(reference, config, rng, options.strength, lookalikes, options.lookup)) {
      const others = lookalikes.map(options.lookup).filter((r): r is ReferenceCharacter => r !== undefined);
      const result = gradeFree(reference, c.drawing, config, { source: "touch", method: options.method, lookalikes: others });
      outcomes.push({ case: c, result, labels: labelsOf(result, c) });
    }
  }
  const correct = outcomes.filter((o) => o.case.injected === "none");
  const accepted = correct.filter((o) => o.result.passed).length;
  const injectedTypes = [...new Set(outcomes.map((o) => o.case.injected))].filter((t) => t !== "none");
  const stats: ErrorStats[] = injectedTypes.map((label) => {
    const withLabel = outcomes.filter((o) => o.case.injected === label);
    return {
      label,
      injected: withLabel.length,
      reported: outcomes.filter((o) => o.labels.has(label)).length,
      truePositive: withLabel.filter((o) => o.labels.has(label)).length,
      anyRejected: withLabel.filter((o) => !o.result.passed).length,
      topLabels: topLabels(withLabel),
    };
  });
  return {
    method: options.method,
    strength: options.strength,
    correct: correct.length,
    accepted,
    acceptRate: correct.length ? accepted / correct.length : 1,
    stats,
    outcomes,
    ms: performance.now() - started,
  };
}

/** The three labels most often reported for a set of outcomes, with counts. */
function topLabels(outcomes: CaseOutcome[]): string {
  const counts = new Map<string, number>();
  for (const o of outcomes) for (const l of o.labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l, c]) => `${l}:${c}`).join(" ");
}

/** Rows for console.table / Markdown: precision, recall (exact label) and rejection rate per type. */
export function statsTable(report: SyntheticReport): Record<string, string | number>[] {
  const pct = (a: number, b: number): string => (b === 0 ? "-" : `${((100 * a) / b).toFixed(1)}%`);
  return report.stats.map((s) => ({
    error: s.label,
    injected: s.injected,
    precision: pct(s.truePositive, s.reported),
    recall: pct(s.truePositive, s.injected),
    rejected: pct(s.anyRejected, s.injected),
    reportedAs: s.topLabels,
  }));
}
