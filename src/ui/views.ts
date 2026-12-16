// Secondary screens: session summary, mastery map, settings (config table), data, about.
import type { InputSource, StrokeError } from "../core/types.ts";
import {
  isBoolParam, isChoiceParam, PARAM_KEYS, PARAMS, resolveConfig, sanitize, SECTION_TITLES, type ConfigOverrides, type Section,
} from "../core/config.ts";
import { allCharacters, getCharacter } from "../data/kanaStore.ts";
import { ROWS } from "../data/rows.ts";
import { RATING_NAMES, retrievability } from "../tutor/scheduler.ts";
import { isLearned, scriptProgress } from "../tutor/learnerModel.ts";
import { allAttempts, allRatings, clearAll, countAttempts, putAttempts, putRatings } from "../storage/db.ts";
import { buildExport, mergeExports, parseExport, pickFileText, saveExport } from "../storage/exportImport.ts";
import type { AppContext } from "./context.ts";
import type { SessionSummary } from "./practiceView.ts";
import { h } from "./dom.ts";
import { glyphThumb } from "./glyph.ts";

const ERROR_LABELS: Record<StrokeError, string> = {
  order: "stroke order", reversed: "reversed stroke", wrongStart: "wrong start", missingBend: "missing bend/hook", direction: "direction",
  shape: "shape", placement: "size/placement", missing: "missing stroke", extra: "extra stroke", merged: "strokes merged", split: "stroke split",
};

// ── Summary ──────────────────────────────────────────────────────────────────

export function summaryView(summary: SessionSummary, onAgain: () => void, onProgress: () => void): HTMLElement {
  const passed = summary.results.filter((r) => r.result.passed).length;
  const seconds = Math.round((summary.endedAt - summary.startedAt) / 1000);
  const errors = new Map<StrokeError, number>();
  for (const r of summary.results) for (const s of r.result.strokes) for (const e of s.errors) errors.set(e, (errors.get(e) ?? 0) + 1);
  const topErrors = [...errors].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const title = summary.mode === "challenge" ? (summary.timedOut ? "Time's up!" : "Challenge done!") : "Session done";
  return h("section", { class: "page summary" },
    h("h2", {}, title),
    h("p", { class: "big" }, `${passed} / ${summary.results.length} correct · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`),
    h("div", { class: "summary-grid" }, summary.results.map((r) => h("div", { class: `summary-cell rating-${RATING_NAMES[r.rating].toLowerCase()}` },
      h("span", { class: "summary-char", lang: "ja" }, r.char), h("span", { class: "summary-rating" }, RATING_NAMES[r.rating])))),
    topErrors.length > 0 ? h("p", {}, "Most frequent: ", topErrors.map(([e, n]) => `${ERROR_LABELS[e]} (${n})`).join(", ")) : null,
    h("div", { class: "row" }, h("button", { class: "primary", onclick: onAgain }, "Another session"), h("button", { onclick: onProgress }, "Progress")),
  );
}

// ── Mastery map ──────────────────────────────────────────────────────────────

export function masteryView(ctx: AppContext): HTMLElement {
  const now = Date.now();
  const characters = allCharacters("basic");
  const cell = (char: string): HTMLElement => {
    const state = ctx.model.chars[char];
    const character = getCharacter(char)!;
    let cls = "unseen";
    let title = `${char} (${character.romaji}): not introduced`;
    if (state) {
      const r = retrievability(state.card, now);
      cls = !isLearned(state) ? "learning" : r > 0.9 ? "strong" : r > 0.7 ? "good" : "weak";
      title = `${char} (${character.romaji}): ${state.passes}/${state.attempts} passed, recall ${(r * 100).toFixed(0)} %, due ${new Date(state.card.due).toLocaleDateString()}`;
    }
    return h("div", { class: `mastery-cell ${cls}`, title }, h("span", { lang: "ja" }, char));
  };
  const progress = (script: "hiragana" | "katakana"): string => {
    const p = scriptProgress(ctx.model, characters, script);
    return `${p.learned} / ${p.total}`;
  };
  return h("section", { class: "page" },
    h("h2", {}, "Progress"),
    h("p", {}, `Hiragana ${progress("hiragana")} · Katakana ${progress("katakana")} · streak ${ctx.model.streak.current} day(s) (best ${ctx.model.streak.best}) · ${ctx.model.attempts} attempts`),
    h("div", { class: "legend" }, ["unseen", "learning", "weak", "good", "strong"].map((c) => h("span", { class: `mastery-cell ${c} legend-cell` }, c))),
    h("div", { class: "mastery" }, ROWS.map((row) => h("div", { class: "mastery-row" }, h("span", { class: "mastery-label" }, row.label), row.chars.map(cell)))),
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────

export function settingsView(ctx: AppContext, onChanged: () => void): HTMLElement {
  let scope: "base" | InputSource = "base";
  const root = h("section", { class: "page settings" });
  const render = (): void => {
    const layer = (): Record<string, unknown> => (scope === "base" ? ctx.overrides.base ?? {} : ctx.overrides.bySource?.[scope] ?? {});
    const setLayer = (values: Record<string, unknown>): void => {
      const next: ConfigOverrides = { ...ctx.overrides };
      if (scope === "base") next.base = values;
      else next.bySource = { ...next.bySource, [scope]: values };
      ctx.overrides = next;
      void ctx.saveOverrides();
      onChanged();
    };
    const effective = resolveConfig(ctx.overrides, scope === "base" ? "touch" : scope);
    const sections = new Map<Section, HTMLElement[]>();
    for (const key of PARAM_KEYS) {
      const spec = PARAMS[key];
      const overridden = Object.prototype.hasOwnProperty.call(layer(), key);
      const value = effective[key];
      const update = (raw: unknown): void => {
        const clean = sanitize(key, raw);
        if (clean !== null) setLayer({ ...layer(), [key]: clean });
        render();
      };
      const reset = (): void => {
        const { [key]: _removed, ...rest } = layer();
        setLayer(rest);
        render();
      };
      let input: HTMLElement;
      if (isBoolParam(spec)) {
        input = h("input", { type: "checkbox", checked: Boolean(value), onchange: ((e: Event) => update((e.target as HTMLInputElement).checked)) as EventListener });
      } else if (isChoiceParam(spec)) {
        input = h("select", { onchange: ((e: Event) => update((e.target as HTMLSelectElement).value)) as EventListener },
          spec.options.map((o) => h("option", { value: o, selected: o === value }, o)));
      } else {
        const out = h("output", {}, String(value));
        input = h("span", { class: "slider" },
          h("input", {
            type: "range", min: spec.min, max: spec.max, step: spec.step, value: String(value),
            oninput: ((e: Event) => (out.textContent = (e.target as HTMLInputElement).value)) as EventListener,
            onchange: ((e: Event) => update(Number((e.target as HTMLInputElement).value))) as EventListener,
          }), out);
      }
      const row = h("div", { class: `param ${overridden ? "overridden" : ""}`, title: spec.help },
        h("label", {}, h("code", {}, key), h("small", {}, spec.help)), input,
        overridden ? h("button", { class: "subtle", onclick: reset, title: "Back to default" }, "↺") : h("span"));
      const list = sections.get(spec.section) ?? [];
      list.push(row);
      sections.set(spec.section, list);
    }
    root.replaceChildren(
      h("h2", {}, "Settings"),
      prefsBlock(ctx, onChanged),
      h("h3", {}, "Parameters"),
      h("p", { class: "muted" }, "Every tunable lives in one table. Overrides can be global or per input source (air usually needs looser tolerances than touch). Values are clamped, so nothing here can break the app."),
      h("div", { class: "row" }, "Editing: ", (["base", "air", "touch", "mouse"] as const).map((s) =>
        h("button", { class: s === scope ? "primary" : "", onclick: () => { scope = s; render(); } }, s === "base" ? "all sources" : s)),
      h("button", { class: "subtle", onclick: () => { setLayer({}); render(); } }, "Reset this layer")),
      ...[...sections].map(([section, rows]) => h("details", { open: section !== "tutor" }, h("summary", {}, SECTION_TITLES[section]), rows)),
    );
  };
  render();
  return root;
}

function prefsBlock(ctx: AppContext, onChanged: () => void): HTMLElement {
  const toggleScript = (script: "hiragana" | "katakana", on: boolean): void => {
    const scripts = new Set(ctx.prefs.scripts);
    if (on) scripts.add(script);
    else scripts.delete(script);
    if (scripts.size === 0) scripts.add(script === "hiragana" ? "katakana" : "hiragana");
    ctx.prefs = { ...ctx.prefs, scripts: (["hiragana", "katakana"] as const).filter((s) => scripts.has(s)) };
    void ctx.savePrefs();
    onChanged();
  };
  return h("div", { class: "prefs" },
    h("label", {}, h("input", { type: "checkbox", checked: ctx.prefs.scripts.includes("hiragana"), onchange: ((e: Event) => toggleScript("hiragana", (e.target as HTMLInputElement).checked)) as EventListener }), " Hiragana"),
    h("label", {}, h("input", { type: "checkbox", checked: ctx.prefs.scripts.includes("katakana"), onchange: ((e: Event) => toggleScript("katakana", (e.target as HTMLInputElement).checked)) as EventListener }), " Katakana"),
    h("label", {}, h("input", { type: "checkbox", checked: ctx.prefs.autoSpeak, onchange: ((e: Event) => { ctx.prefs = { ...ctx.prefs, autoSpeak: (e.target as HTMLInputElement).checked }; void ctx.savePrefs(); }) as EventListener }), " Speak each new target"),
    h("label", {}, h("input", { type: "checkbox", checked: ctx.prefs.prompt === "recall", onchange: ((e: Event) => { ctx.prefs = { ...ctx.prefs, prompt: (e.target as HTMLInputElement).checked ? "recall" : "copy" }; void ctx.savePrefs(); onChanged(); }) as EventListener }), " Draw from memory (hide the character in Review and Challenge, and for learned kana in Learn)"),
  );
}

// ── Data ─────────────────────────────────────────────────────────────────────

export function dataView(ctx: AppContext): HTMLElement {
  const status = h("p", { class: "muted" }, "…");
  const message = h("p", { class: "message" });
  const refresh = async (): Promise<void> => {
    const n = await countAttempts().catch(() => 0);
    status.textContent = `${n} attempts logged on this device · storage ${ctx.persisted === true ? "persistent" : ctx.persisted === false ? "NOT persistent (may be evicted)" : "persistence unknown"}`;
  };
  void refresh();
  const exportAll = async (): Promise<void> => {
    const data = buildExport(await allAttempts(), await allRatings(), ctx.model, Date.now());
    const how = await saveExport(data, `air-kana-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`);
    message.textContent = `Exported ${data.attempts.length} attempts (${how}).`;
  };
  const importFile = async (): Promise<void> => {
    const text = await pickFileText();
    if (!text) return;
    try {
      const incoming = parseExport(text);
      const merged = mergeExports({ attempts: await allAttempts(), ratings: await allRatings() }, incoming);
      await putAttempts(merged.attempts);
      await putRatings(merged.ratings);
      message.textContent = `Imported ${merged.added} new attempts (${incoming.attempts.length} in the file).`;
      void refresh();
    } catch (error) {
      message.textContent = `Import failed: ${(error as Error).message}`;
    }
  };
  const wipe = async (): Promise<void> => {
    if (!confirm("Delete all progress and the attempt log on this device? Export first if you need the data.")) return;
    await clearAll();
    location.reload();
  };
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  return h("section", { class: "page" },
    h("h2", {}, "Data"),
    status,
    h("p", {}, "Every attempt is logged on this device (raw hand landmarks, strokes, verdicts; never video). Export the log to share it for tuning and evaluation."),
    ios ? h("p", { class: "warn" }, "iPhone/iPad: add the app to the Home Screen, or Safari may delete this data after ~7 days without a visit. Export before uninstalling.") : null,
    h("div", { class: "row" },
      h("button", { class: "primary", onclick: () => void exportAll() }, "Export log (JSON)"),
      h("button", { onclick: () => void importFile() }, "Import log"),
      h("a", { class: "button", href: `${import.meta.env.BASE_URL}dev/replay.html` }, "Replay harness"),
      h("a", { class: "button", href: `${import.meta.env.BASE_URL}dev/rate.html` }, "Rate attempts"),
      h("a", { class: "button", href: `${import.meta.env.BASE_URL}dev/contact-sheet.html` }, "Contact sheet"),
    ),
    message,
    h("h3", {}, "Danger zone"),
    h("button", { class: "danger", onclick: () => void wipe() }, "Delete all data on this device"),
  );
}

// ── About ────────────────────────────────────────────────────────────────────

export function aboutView(ctx: AppContext): HTMLElement {
  const sample = getCharacter("あ");
  return h("section", { class: "page about" },
    h("h2", {}, "About Air Kana Tutor"),
    sample ? glyphThumb(sample.rawPaths, "about-glyph") : null,
    h("p", {}, "Learn hiragana and katakana by drawing them in the air in front of the camera — or with touch or a mouse. The app tracks your hand, turns finger movement into strokes, checks stroke order, direction and shape, explains what went wrong and schedules what to practise next (FSRS)."),
    h("h3", {}, "How to draw in the air"),
    h("ul", {},
      h("li", {}, "Pinch: touch thumb and index finger together to put the pen down, open them to lift it."),
      h("li", {}, "Two-finger: index finger up draws; index and middle finger up hovers."),
      h("li", {}, "Override (testing): hold Space or touch the screen to draw with the index fingertip."),
      h("li", {}, "Keep your hand inside the box; use Calibrate if the box feels too big or off-centre.")),
    h("h3", {}, "Credits and licences"),
    h("p", {}, "Stroke data: ", h("a", { href: "https://kanjivg.tagaini.net", target: "_blank", rel: "noopener" }, "KanjiVG"),
      " © Ulrich Apel, licensed under ", h("a", { href: "https://creativecommons.org/licenses/by-sa/3.0/", target: "_blank", rel: "noopener" }, "CC BY-SA 3.0"),
      ". The app's kana.json is derived from KanjiVG (paths sampled and cleaned) and is distributed under the same licence."),
    h("p", {}, "Hand tracking: MediaPipe Hand Landmarker (Apache 2.0). Scheduling: ts-fsrs (MIT)."),
    h("p", { class: "muted" }, `Version ${ctx.appVersion} · semester project, Návrh inteligentních systémů.`),
  );
}
