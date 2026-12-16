// Replay harness: loads an exported log (or this device's log) and re-runs the pen
// detector, smoothing and the matcher with a changed config, so threshold changes are compared on
// real recorded attempts. "Reproduce" re-runs every attempt with its own logged config and must give
// identical verdicts. Detectors can be tuned this way per detector; comparing detectors against each
// other needs separate recording sessions (a pinch session contains pinch gestures).
import "../ui/styles.css";
import "./dev.css";
import type { PenDetectorId, Point } from "../core/types.ts";
import { fromOverrides, hasParam } from "../core/config.ts";
import { getCharacter, type KanaCharacter } from "../data/kanaStore.ts";
import { lookalikesOf } from "../data/lookalikes.ts";
import { replayAttempt, sameOutcome } from "../replay/replayCore.ts";
import { allAttempts } from "../storage/db.ts";
import { parseExport, pickFileText } from "../storage/exportImport.ts";
import type { AttemptLogEntry } from "../storage/logTypes.ts";
import { h, svg } from "../ui/dom.ts";
import { BOX, pathElement, polylineElement } from "../ui/glyph.ts";

let attempts: AttemptLogEntry[] = [];
const overridesInput = h("textarea", { rows: 5, cols: 50, placeholder: "key=value per line, e.g.\npinch_on=0.3\nendpoint_tolerance_min=0.12" });
const detectorSelect = h("select", {}, h("option", { value: "" }, "logged detector"), ["pinch", "twoFinger", "override"].map((d) => h("option", { value: d }, d)));
const info = h("p", { class: "muted" }, "No log loaded.");
const output = h("div");

function parseOverrides(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split(/\n/)) {
    const [key, value] = line.split("=").map((s) => s.trim());
    if (key && value !== undefined && hasParam(key)) result[key] = value;
  }
  return result;
}

const lookalikesFor = (char: string): KanaCharacter[] => lookalikesOf(char).map(getCharacter).filter((c): c is KanaCharacter => !!c);

function thumb(strokes: Point[][], ref: KanaCharacter): SVGSVGElement {
  const root = svg("svg", { viewBox: `-10 -10 ${BOX + 20} ${BOX + 20}`, class: "replay-panel" });
  for (const d of ref.rawPaths) root.append(pathElement(d, "ref"));
  for (const s of strokes) root.append(polylineElement(s, "drawn"));
  return root;
}

const describe = (r: { passed: boolean; misses: number; strokes: { errors: string[] }[]; confusedWith?: string }): string =>
  `${r.passed ? "pass" : "FAIL"} · ${r.misses} miss · ${[...new Set(r.strokes.flatMap((s) => s.errors))].join(", ") || "-"}${r.confusedWith ? ` · looks like ${r.confusedWith}` : ""}`;

function run(reproduce: boolean): void {
  const overrides = parseOverrides(overridesInput.value);
  const detector = (detectorSelect.value || undefined) as PenDetectorId | undefined;
  let changed = 0;
  let passedBefore = 0;
  let passedAfter = 0;
  const rows: HTMLElement[] = [];
  const started = performance.now();
  for (const entry of attempts) {
    const ref = getCharacter(entry.char);
    if (!ref) continue;
    const config = reproduce ? fromOverrides(entry.config.values) : fromOverrides(entry.config.values, overrides);
    const replayed = replayAttempt(entry, ref, config, { detector: reproduce ? undefined : detector, lookalikes: lookalikesFor(entry.char) });
    const same = sameOutcome(entry.result, replayed.result);
    if (!same) changed++;
    if (entry.result.passed) passedBefore++;
    if (replayed.result.passed) passedAfter++;
    rows.push(h("tr", { class: same ? "" : "changed" },
      h("td", {}, h("span", { lang: "ja", style: "font-size:22px" }, entry.char)),
      h("td", {}, `${entry.mode} · ${entry.source}${entry.penDetector ? ` (${entry.penDetector})` : ""}`, h("br"), new Date(entry.createdAt).toLocaleString(), h("br"), entry.tracker ? `${entry.tracker.fps} fps ${entry.tracker.delegate}` : ""),
      h("td", {}, thumb(entry.strokes, ref)),
      h("td", {}, describe(entry.result)),
      h("td", {}, thumb(replayed.strokes, ref)),
      h("td", {}, describe(replayed.result), same ? "" : " ← changed"),
    ));
  }
  const ms = performance.now() - started;
  output.replaceChildren(
    h("p", { class: "big" }, reproduce
      ? `Reproduce: ${attempts.length - changed} / ${attempts.length} identical${changed ? ` — ${changed} differ!` : " ✓"}`
      : `Pass rate ${passedBefore} → ${passedAfter} of ${attempts.length} · ${changed} attempts changed`),
    h("p", { class: "muted" }, `${ms.toFixed(0)} ms`),
    h("table", { class: "dev-table" },
      h("tr", {}, h("th", {}, "char"), h("th", {}, "attempt"), h("th", {}, "logged strokes"), h("th", {}, "logged verdict"), h("th", {}, "replayed strokes"), h("th", {}, "replayed verdict")),
      rows),
  );
}

function loaded(entries: AttemptLogEntry[], from: string): void {
  attempts = entries;
  const air = entries.filter((e) => e.source === "air").length;
  info.textContent = `${entries.length} attempts from ${from} (${air} air).`;
  run(true);
}

document.getElementById("app")!.replaceChildren(
  h("header", { class: "dev-header" }, h("h1", {}, "Replay harness"), h("p", {}, h("a", { href: "../" }, "app"))),
  h("div", { class: "row" },
    h("button", { onclick: async () => loaded(await allAttempts(), "this device") }, "Load this device's log"),
    h("button", { onclick: async () => { const text = await pickFileText(); if (text) loaded(parseExport(text).attempts, "file"); } }, "Load export file…")),
  info,
  h("div", { class: "row" }, overridesInput, h("div", {}, "Pen detector: ", detectorSelect)),
  h("div", { class: "row" },
    h("button", { class: "primary", onclick: () => run(false) }, "Replay with overrides"),
    h("button", { onclick: () => run(true) }, "Reproduce (logged config)")),
  output,
);
