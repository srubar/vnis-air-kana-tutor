// Dev page: raw-vs-cleaned contact sheet for all kana, to check the stroke cleanup
// by eye. Left: raw KanjiVG strokes (flattened paths); right: the cleaned polylines the matcher uses,
// with vertices, start arrows and the analysis (required corners red, optional corners grey, loops).
// Click a card to animate the reference strokes.  ?chars=あいう limits the sheet; ?group=dakuten.
import "../ui/styles.css";
import "./dev.css";
import type { Vec2 } from "../core/types.ts";
import { defaults } from "../core/config.ts";
import { allCharacters, getCharacter, type KanaCharacter } from "../data/kanaStore.ts";
import { flattenPath, KANJIVG_VIEWBOX } from "../data/kanjivgParse.ts";
import { analyzeReference, pointAt } from "../matcher/judge.ts";
import { h, svg } from "../ui/dom.ts";
import { animateGlyph, BOX, polylineElement } from "../ui/glyph.ts";

const params = new URLSearchParams(location.search);
const chars = params.get("chars");
const group = (params.get("group") ?? "basic") as KanaCharacter["group"];
const characters = chars ? [...chars].map(getCharacter).filter((c): c is KanaCharacter => !!c) : allCharacters(group);
const config = defaults();

function panel(strokes: Vec2[][], cls: string, withVertices: boolean): SVGSVGElement {
  const root = svg("svg", { viewBox: `-6 -6 ${BOX + 12} ${BOX + 12}`, class: `sheet-panel ${cls}` });
  root.append(svg("rect", { x: 0, y: 0, width: BOX, height: BOX, class: "sheet-frame" }));
  strokes.forEach((stroke, i) => {
    root.append(polylineElement(stroke, "sheet-stroke"));
    if (withVertices) for (const p of stroke) root.append(svg("circle", { cx: p.x * BOX, cy: p.y * BOX, r: 0.9, class: "sheet-vertex" }));
    const start = stroke[0];
    root.append(svg("circle", { cx: start.x * BOX, cy: start.y * BOX, r: 2.2, class: "sheet-start" }));
    const label = svg("text", { x: start.x * BOX + 3, y: start.y * BOX - 3, class: "sheet-label" });
    label.textContent = String(i + 1);
    root.append(label);
  });
  return root;
}

function card(c: KanaCharacter): HTMLElement {
  const raw = c.rawPaths.map((d) => flattenPath(d).map((p) => ({ x: p.x / KANJIVG_VIEWBOX, y: p.y / KANJIVG_VIEWBOX })));
  const cleaned = panel(c.strokes, "cleaned", true);
  const notes: string[] = [];
  c.samples.forEach((stroke, i) => {
    const a = analyzeReference(stroke, config);
    for (const corner of a.corners) {
      const p = pointAt(a.points, corner.fraction);
      cleaned.append(svg("circle", { cx: p.x * BOX, cy: p.y * BOX, r: 3, class: corner.required ? "sheet-corner-req" : "sheet-corner-opt" }));
    }
    const tags = [a.isLoop ? "loop" : "", a.length < 0.18 ? "short" : "", a.bulgeDepth >= config.bend_min_depth && a.corners.every((k) => !k.required) ? "bowed" : ""].filter(Boolean);
    notes.push(`s${i + 1}: len ${a.length.toFixed(2)}, ${a.corners.filter((k) => k.required).length} req${tags.length ? ", " + tags.join(", ") : ""}`);
  });
  const anim = svg("g", { class: "sheet-anim" });
  cleaned.append(anim);
  const el = h("div", { class: "sheet-card", title: "click to animate" },
    h("div", { class: "sheet-head" }, h("span", { class: "sheet-char", lang: "ja" }, c.char), ` ${c.romaji} · ${c.strokes.length} stroke${c.strokes.length === 1 ? "" : "s"} · ${c.strokes.reduce((n, s) => n + s.length, 0)} vertices`),
    h("div", { class: "sheet-panels" }, panel(raw, "raw", false), cleaned),
    h("div", { class: "sheet-notes" }, notes.join(" · ")));
  el.addEventListener("click", () => {
    anim.replaceChildren();
    void animateGlyph(anim, c.rawPaths, "hint-anim");
  });
  return el;
}

document.getElementById("app")!.replaceChildren(
  h("header", { class: "dev-header" }, h("h1", {}, "Contact sheet"),
    h("p", {}, "Raw KanjiVG strokes (left) vs cleaned strokes (right). Red = required corner, grey = optional corner. Numbers = stroke order, dots = start. ",
      h("a", { href: "?group=basic" }, "basic"), " · ", h("a", { href: "?group=dakuten" }, "dakuten"), " · ", h("a", { href: "../" }, "app"))),
  h("div", { class: "sheet" }, characters.map(card)),
);
