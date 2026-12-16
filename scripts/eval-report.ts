// Evaluation report from exported attempt logs. Writes Markdown + CSV tables to eval-out/.
//
//   npm run eval-report -- <export.json | directory>... [--out eval-out] [--synthetic] [--replay key=value,...]
//
// Q1 air vs touch vs mouse: success rate, time per character, rate of each error type
// Q2 character complexity (air): success by stroke count and by curvature
// Q3 laptop vs phone: tracking fps, GPU vs CPU delegate, pen-detection failures, success
// Q4 pen-down methods: pinch vs two-finger vs override, fingertip vs midpoint
// Q5 matcher quality: synthetic precision/recall (--synthetic) and agreement with a human rater
//    (ratings made on dev/rate.html, included in the export): agreement, Cohen's κ, per-error P/R
// Q6 adaptive vs random order: repeated-error rate per learner and day
// Each export file counts as one learner (one device).
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaults, fromOverrides } from "../src/core/config.ts";
import { STROKE_ERRORS, type StrokeError } from "../src/core/types.ts";
import { allCharacters, getCharacter } from "../src/data/kanaStore.ts";
import { lookalikesOf } from "../src/data/lookalikes.ts";
import { analyzeReference, requiredCorners } from "../src/matcher/judge.ts";
import { runSynthetic, statsTable } from "../src/matcher/synthetic.ts";
import { replayAttempt } from "../src/replay/replayCore.ts";
import { parseExport } from "../src/storage/exportImport.ts";
import type { AttemptLogEntry, RaterVerdict } from "../src/storage/logTypes.ts";

type Row = Record<string, string | number>;
type Attempt = AttemptLogEntry & { learner: string };

const args = process.argv.slice(2);
const inputs: string[] = [];
let outDir = "eval-out";
let synthetic = false;
let replayOverrides: Record<string, string> | null = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out") outDir = args[++i];
  else if (args[i] === "--synthetic") synthetic = true;
  else if (args[i] === "--replay") replayOverrides = Object.fromEntries(args[++i].split(",").map((kv) => kv.split("=")));
  else inputs.push(args[i]);
}

const files = inputs.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith(".json")).map((f) => join(p, f)) : [p]));
let attempts: Attempt[] = [];
const ratings: RaterVerdict[] = [];
for (const file of files) {
  const data = parseExport(readFileSync(file, "utf8"));
  attempts.push(...data.attempts.map((a) => ({ ...a, learner: file })));
  ratings.push(...data.ratings);
}
// The same attempt can arrive in several exports (import/merge): keep one.
attempts = [...new Map(attempts.map((a) => [a.id, a])).values()].sort((a, b) => a.createdAt - b.createdAt);

if (replayOverrides) {
  // Re-grade every attempt with a candidate config (what-if report).
  attempts = attempts.map((a) => {
    const ref = getCharacter(a.char);
    if (!ref) return a;
    const lookalikes = lookalikesOf(a.char).map(getCharacter).filter((c) => c !== undefined);
    const { strokes, result } = replayAttempt(a, ref, fromOverrides(a.config.values, replayOverrides!), { lookalikes });
    return { ...a, strokes, result };
  });
}

mkdirSync(outDir, { recursive: true });
const markdown: string[] = [`# Evaluation report`, ``, `${attempts.length} attempts from ${files.length} file(s), ${ratings.length} rater verdicts.${replayOverrides ? ` Re-graded with ${JSON.stringify(replayOverrides)}.` : ""}`, ``];

const pct = (a: number, b: number): string => (b === 0 ? "-" : `${((100 * a) / b).toFixed(1)}%`);
const mean = (xs: number[]): string => (xs.length === 0 ? "-" : (xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(1));
const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? NaN : s[Math.floor(s.length / 2)];
};
const errorsOf = (a: AttemptLogEntry): Set<StrokeError> => new Set(a.result.strokes.flatMap((s) => s.errors));

function table(title: string, name: string, rows: Row[]): void {
  markdown.push(`## ${title}`, "");
  if (rows.length === 0) {
    markdown.push("_no data_", "");
    return;
  }
  const cols = Object.keys(rows[0]);
  markdown.push(`| ${cols.join(" | ")} |`, `| ${cols.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${cols.map((c) => r[c]).join(" | ")} |`), "");
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => JSON.stringify(r[c] ?? "")).join(","))].join("\n");
  writeFileSync(join(outDir, `${name}.csv`), csv + "\n");
}

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    map.set(k, [...(map.get(k) ?? []), item]);
  }
  return map;
}

function summaryRow(label: Row, group: AttemptLogEntry[]): Row {
  const durations = group.map((a) => a.result.durationMs).filter((d): d is number => d !== undefined);
  const row: Row = { ...label, attempts: group.length, success: pct(group.filter((a) => a.result.passed).length, group.length), "misses/attempt": mean(group.map((a) => a.result.misses)), "median s/char": durations.length ? (median(durations) / 1000).toFixed(1) : "-" };
  return row;
}

function errorRates(label: Row, group: AttemptLogEntry[]): Row {
  const row: Row = { ...label, attempts: group.length };
  for (const e of STROKE_ERRORS) row[e] = pct(group.filter((a) => errorsOf(a).has(e)).length, group.length);
  return row;
}

// ── Q1 ──
const bySource = groupBy(attempts, (a) => a.source);
table("Q1 — success and time by input source", "q1_by_source", [...bySource].map(([source, g]) => summaryRow({ source }, g)));
table("Q1 — error-type rate by input source (share of attempts with the error)", "q1_errors_by_source", [...bySource].map(([source, g]) => errorRates({ source }, g)));
table("Q1 — by input source and mode", "q1_by_source_mode", [...groupBy(attempts, (a) => `${a.source}/${a.mode}`)].map(([k, g]) => summaryRow({ "source/mode": k }, g)));

// ── Q2 ──
const config = defaults();
const complexity = new Map<string, { strokes: number; curvature: number }>();
for (const c of allCharacters("basic")) {
  const analyses = c.samples.map((s) => analyzeReference(s, config));
  const curvature = analyses.reduce((sum, a) => sum + requiredCorners(a).length + (a.isLoop ? 2 : 0) + (requiredCorners(a).length === 0 && a.bulgeDepth >= config.bend_min_depth ? 1 : 0), 0);
  complexity.set(c.char, { strokes: c.samples.length, curvature });
}
const curvatureClass = (n: number): string => (n === 0 ? "0 straight" : n <= 2 ? "1–2 low" : n <= 4 ? "3–4 medium" : "5+ high");
const air = attempts.filter((a) => a.source === "air");
for (const [label, subset] of [["air", air], ["all sources", attempts]] as const) {
  table(`Q2 — success by stroke count (${label})`, `q2_strokes_${label.replace(" ", "_")}`,
    [...groupBy(subset, (a) => String(complexity.get(a.char)?.strokes ?? "?"))].sort((x, y) => x[0].localeCompare(y[0])).map(([k, g]) => summaryRow({ strokes: k }, g)));
  table(`Q2 — success by curvature (${label}; corners + loops×2 + bowed strokes)`, `q2_curvature_${label.replace(" ", "_")}`,
    [...groupBy(subset, (a) => curvatureClass(complexity.get(a.char)?.curvature ?? 0))].sort((x, y) => x[0].localeCompare(y[0])).map(([k, g]) => summaryRow({ curvature: k }, g)));
}
table("Q2 — per character (air)", "q2_per_char_air", [...groupBy(air, (a) => a.char)].sort((x, y) => x[1].length - y[1].length).reverse()
  .map(([char, g]) => ({ ...summaryRow({ char }, g), strokes: complexity.get(char)?.strokes ?? "?", curvature: complexity.get(char)?.curvature ?? "?" })));

// ── Q3 ──
const deviceClass = (a: AttemptLogEntry): string => {
  const ua = a.device.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  return "desktop";
};
const lostFrameRate = (a: AttemptLogEntry): number => (a.frames && a.frames.length > 0 ? a.frames.filter((f) => !f.landmarks).length / a.frames.length : NaN);
const penFailure = (a: AttemptLogEntry): boolean => ["merged", "split", "extra"].some((e) => errorsOf(a).has(e as StrokeError));
table("Q3 — tracking and pen detection by device (air)", "q3_devices", [...groupBy(air, (a) => `${deviceClass(a)}`)].map(([device, g]) => ({
  device,
  attempts: g.length,
  "fps (mean)": mean(g.map((a) => a.tracker?.fps ?? NaN).filter(Number.isFinite)),
  "fps (min)": Math.min(...g.map((a) => a.tracker?.fps ?? Infinity)),
  GPU: g.filter((a) => a.tracker?.delegate === "GPU").length,
  CPU: g.filter((a) => a.tracker?.delegate === "CPU").length,
  "hand lost (frames)": pct(g.reduce((s, a) => s + (lostFrameRate(a) || 0), 0), g.length),
  "pen-detection failures": pct(g.filter(penFailure).length, g.length),
  success: pct(g.filter((a) => a.result.passed).length, g.length),
})));
table("Q3 — by browser user agent (air)", "q3_user_agents", [...groupBy(air, (a) => a.device.userAgent.replace(/\s+/g, " ").slice(0, 90))].map(([ua, g]) => summaryRow({ "user agent": ua }, g)));

// ── Q4 ──
const detectorKey = (a: AttemptLogEntry): string => (a.penDetector === "pinch" ? `pinch (${String(a.config.values.pinch_pointer)})` : a.penDetector ?? "?");
table("Q4 — pen-down methods (air)", "q4_detectors", [...groupBy(air, detectorKey)].map(([detector, g]) => ({
  ...summaryRow({ detector }, g),
  "pen-detection failures": pct(g.filter(penFailure).length, g.length),
  merged: pct(g.filter((a) => errorsOf(a).has("merged")).length, g.length),
  split: pct(g.filter((a) => errorsOf(a).has("split")).length, g.length),
  extra: pct(g.filter((a) => errorsOf(a).has("extra")).length, g.length),
})));

// ── Q5 ──
if (synthetic) {
  for (const method of ["hungarian", "dp"] as const) {
    const report = runSynthetic(allCharacters("basic"), config, { method, strength: 1, seed: 20261030, lookalikesOf, lookup: getCharacter });
    markdown.push(`Synthetic (${method}): accept rate ${(100 * report.acceptRate).toFixed(1)}% on ${report.correct} sloppy-but-correct drawings.`, "");
    table(`Q5 — synthetic precision/recall per error type (${method})`, `q5_synthetic_${method}`, statsTable(report));
  }
}
const byId = new Map(attempts.map((a) => [a.id, a]));
const rated = ratings.filter((r) => byId.has(r.attemptId));
if (rated.length > 0) {
  let tp = 0, tn = 0, fp = 0, fn = 0;
  for (const r of rated) {
    const matcherOk = byId.get(r.attemptId)!.result.passed;
    if (matcherOk && r.ok) tp++;
    else if (!matcherOk && !r.ok) tn++;
    else if (matcherOk && !r.ok) fp++;
    else fn++;
  }
  const n = rated.length;
  const po = (tp + tn) / n;
  const pe = ((tp + fp) / n) * ((tp + fn) / n) + ((tn + fn) / n) * ((tn + fp) / n);
  const kappa = pe === 1 ? 1 : (po - pe) / (1 - pe);
  table("Q5 — matcher vs human rater (accept/reject)", "q5_rater_agreement", [{
    rated: n, "both accept": tp, "both reject": tn, "matcher accepts, rater rejects": fp, "matcher rejects, rater accepts": fn,
    agreement: pct(tp + tn, n), "Cohen's κ": kappa.toFixed(3),
  }]);
  table("Q5 — per error type, matcher vs rater (attempts both judged wrong)", "q5_rater_errors", STROKE_ERRORS.map((e) => {
    const both = rated.filter((r) => !r.ok);
    const m = both.filter((r) => errorsOf(byId.get(r.attemptId)!).has(e));
    const h = both.filter((r) => r.errors.includes(e));
    const agree = both.filter((r) => r.errors.includes(e) && errorsOf(byId.get(r.attemptId)!).has(e));
    return { error: e, "rater says": h.length, "matcher says": m.length, both: agree.length, precision: pct(agree.length, m.length), recall: pct(agree.length, h.length) };
  }));
} else {
  markdown.push("## Q5 — matcher vs human rater", "", "_no rater verdicts in the input (rate attempts on dev/rate.html, then export)_", "");
}

// ── Q6 ──
// A repeated error: an attempt shows an error type the previous attempt of the same character (same
// learner) also showed. Lower is better: the tutor is meant to fix errors, not let them recur.
const arm = (a: AttemptLogEntry): string => String(a.config.values.selection ?? "adaptive");
const repeatRows: Row[] = [];
for (const [key, g] of groupBy(attempts, (a) => `${arm(a)}|${a.learner}`)) {
  const last = new Map<string, Set<StrokeError>>();
  let opportunities = 0;
  let repeats = 0;
  const days = new Set<string>();
  for (const a of g) {
    days.add(new Date(a.createdAt).toISOString().slice(0, 10));
    const errs = errorsOf(a);
    const before = last.get(a.char);
    if (before && before.size > 0) {
      opportunities++;
      if ([...before].some((e) => errs.has(e))) repeats++;
    }
    last.set(a.char, errs);
  }
  const [selection, learner] = key.split("|");
  repeatRows.push({ selection, learner: learner.split(/[\\/]/).pop()!, attempts: g.length, days: days.size, "repeat chances": opportunities, "repeated errors": pct(repeats, opportunities), success: pct(g.filter((a) => a.result.passed).length, g.length) });
}
table("Q6 — repeated errors, adaptive vs random order", "q6_repeated_errors", repeatRows);
table("Q6 — success by day and order", "q6_by_day", [...groupBy(attempts, (a) => `${arm(a)} ${new Date(a.createdAt).toISOString().slice(0, 10)}`)].sort((x, y) => x[0].localeCompare(y[0])).map(([k, g]) => summaryRow({ "order / day": k }, g)));

// ── Selection reasons (tutor behaviour) ──
table("Tutor — items by selection reason", "tutor_selection", [...groupBy(attempts, (a) => a.selectionReason ?? "?")].map(([reason, g]) => summaryRow({ reason }, g)));

writeFileSync(join(outDir, "report.md"), markdown.join("\n") + "\n");
console.log(markdown.join("\n"));
console.log(`\nWritten to ${outDir}/`);
