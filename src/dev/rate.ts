// Human rater page: shows logged attempts one at a time — the drawn strokes numbered
// in drawing order with their start points, next to the target — without the matcher's verdict, and
// records the rater's judgement. Ratings are stored on this device and included in exports;
// scripts/eval-report.ts computes the agreement (Cohen's κ) with the matcher.
import "../ui/styles.css";
import "./dev.css";
import { STROKE_ERRORS, type StrokeError } from "../core/types.ts";
import { createRng } from "../core/rng.ts";
import { getCharacter } from "../data/kanaStore.ts";
import { allAttempts, allRatings, putRatings } from "../storage/db.ts";
import type { AttemptLogEntry, RaterVerdict } from "../storage/logTypes.ts";
import { h, svg } from "../ui/dom.ts";
import { BOX, pathElement, polylineElement } from "../ui/glyph.ts";

const app = document.getElementById("app")!;
const raterInput = h("input", { placeholder: "rater name", value: localStorage.getItem("rater") ?? "" });
let queue: AttemptLogEntry[] = [];
let rated = new Map<string, RaterVerdict>();

function stage(entry: AttemptLogEntry): SVGSVGElement {
  const root = svg("svg", { viewBox: `-10 -10 ${BOX + 20} ${BOX + 20}`, class: "rate-stage" });
  root.append(svg("rect", { x: 0, y: 0, width: BOX, height: BOX, class: "sheet-frame" }));
  entry.strokes.forEach((s, i) => {
    root.append(polylineElement(s, "sheet-stroke"));
    if (s.length === 0) return;
    root.append(svg("circle", { cx: s[0].x * BOX, cy: s[0].y * BOX, r: 2.4, class: "sheet-start" }));
    const label = svg("text", { x: s[0].x * BOX + 3, y: s[0].y * BOX - 3, class: "sheet-label" });
    label.textContent = String(i + 1);
    root.append(label);
  });
  return root;
}

function render(): void {
  const next = queue.find((e) => !rated.has(e.id));
  if (!next) {
    app.replaceChildren(h("h1", {}, "All sampled attempts are rated."), h("p", {}, `${rated.size} ratings stored. Export them from the app's Data screen.`), h("a", { href: "../" }, "app"));
    return;
  }
  const ref = getCharacter(next.char);
  const checks = new Map<StrokeError, HTMLInputElement>();
  const note = h("input", { placeholder: "note (optional)", size: 40 });
  const save = async (ok: boolean): Promise<void> => {
    const rater = raterInput.value.trim() || "anonymous";
    localStorage.setItem("rater", rater);
    const verdict: RaterVerdict = {
      attemptId: next.id, rater, ok, errors: [...checks].filter(([, c]) => c.checked).map(([e]) => e), note: note.value, createdAt: Date.now(),
    };
    await putRatings([verdict]);
    rated.set(next.id, verdict);
    render();
  };
  const reference = svg("svg", { viewBox: `-10 -10 ${BOX + 20} ${BOX + 20}`, class: "replay-panel" });
  for (const d of ref?.rawPaths ?? []) reference.append(pathElement(d, "ref"));
  app.replaceChildren(
    h("header", { class: "dev-header" }, h("h1", {}, "Rate attempts"), h("p", {}, `Rated ${rated.size} of ${queue.length} sampled · rater: `, raterInput, " · ", h("a", { href: "../" }, "app"))),
    h("p", {}, `Target: `, h("span", { lang: "ja", style: "font-size:28px" }, next.char), ` (${ref?.romaji ?? "?"}) · ${next.mode} mode · ${next.source}. Numbers = drawing order, dots = where each stroke started.`),
    h("div", { class: "row" }, stage(next), reference),
    h("p", {}, "If it is wrong, what is wrong?"),
    h("div", { class: "rate-grid" }, STROKE_ERRORS.map((e) => {
      const box = h("input", { type: "checkbox" });
      checks.set(e, box);
      return h("label", {}, box, ` ${e}`);
    })),
    h("div", { class: "row" }, note),
    h("div", { class: "row" },
      h("button", { class: "primary", onclick: () => void save(true) }, "Correct ✓"),
      h("button", { class: "danger", onclick: () => void save(false) }, "Wrong ✗"),
      h("button", { class: "subtle", onclick: () => { queue = queue.filter((e) => e !== next); render(); } }, "Skip")),
  );
}

async function start(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const sampleSize = Number(params.get("n") ?? 100);
  const attempts = (await allAttempts()).filter((e) => e.strokes.length > 0);
  // A fixed shuffle, so every rater sees the same sample.
  const rng = createRng(Number(params.get("seed") ?? 42));
  const shuffled = attempts.map((a) => ({ a, k: rng.next() })).sort((x, y) => x.k - y.k).map((x) => x.a);
  queue = shuffled.slice(0, sampleSize);
  rated = new Map((await allRatings()).map((r) => [r.attemptId, r]));
  render();
}

void start();
