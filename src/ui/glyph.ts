// Reference glyph rendering in SVG (KanjiVG 109×109 box) and stroke animation for hints.
import type { Vec2 } from "../core/types.ts";
import { KANJIVG_VIEWBOX } from "../data/kanjivgParse.ts";
import { svg, sleep } from "./dom.ts";

export const BOX = KANJIVG_VIEWBOX;

/** Unit-square point → SVG box coordinates. */
export const toBox = (p: Vec2): Vec2 => ({ x: p.x * BOX, y: p.y * BOX });

export function pathElement(d: string, cls: string): SVGPathElement {
  return svg("path", { d, class: cls });
}

export function polylineElement(points: readonly Vec2[], cls: string): SVGPolylineElement {
  return svg("polyline", { points: points.map((p) => `${(p.x * BOX).toFixed(2)},${(p.y * BOX).toFixed(2)}`).join(" "), class: cls });
}

/** Draws a path progressively from its start, like a pen. Resolves when done (or when cancelled). */
export async function animatePath(path: SVGPathElement, durationMs: number, signal?: AbortSignal): Promise<void> {
  const length = path.getTotalLength();
  path.style.strokeDasharray = `${length}`;
  path.style.strokeDashoffset = `${length}`;
  const animation = path.animate([{ strokeDashoffset: length }, { strokeDashoffset: 0 }], { duration: durationMs, easing: "ease-in-out", fill: "forwards" });
  signal?.addEventListener("abort", () => animation.cancel(), { once: true });
  try {
    await animation.finished;
  } catch {
    // cancelled
  }
}

/** Animates every stroke of a glyph in order into `group`. */
export async function animateGlyph(group: SVGGElement, rawPaths: readonly string[], cls: string, signal?: AbortSignal, perStrokeMs = 650): Promise<void> {
  for (const d of rawPaths) {
    if (signal?.aborted) return;
    const path = pathElement(d, cls);
    group.append(path);
    await animatePath(path, perStrokeMs, signal);
    await sleep(120);
  }
}

/** A small static rendering of a character (cards, summary, mastery map). */
export function glyphThumb(rawPaths: readonly string[], cls = "thumb"): SVGSVGElement {
  const root = svg("svg", { viewBox: `0 0 ${BOX} ${BOX}`, class: cls });
  for (const d of rawPaths) root.append(pathElement(d, "glyph-stroke"));
  return root;
}
