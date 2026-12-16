// Parses KanjiVG SVG text into stroke polylines. Cubic segments
// are flattened with a fixed number of samples per curve, so the cleaned data matches the data the
// matcher thresholds were tuned on.
import type { Vec2 } from "../core/types.ts";

/** KanjiVG viewBox side. */
export const KANJIVG_VIEWBOX = 109;
export const SAMPLES_PER_CURVE = 10;

export type KanjiVgPath = { id: string; d: string };

/** Every stroke <path> of the SVG in document order (= stroke order). */
export function parsePathTags(svgText: string): KanjiVgPath[] {
  const result: KanjiVgPath[] = [];
  for (const match of svgText.matchAll(/<path([^>]*)>/g)) {
    const attributes = match[1];
    const d = /\bd="([^"]+)"/.exec(attributes);
    if (!d) continue;
    const id = /\bid="([^"]+)"/.exec(attributes);
    result.push({ id: id ? id[1] : "", d: d[1] });
  }
  return result;
}

function tokenize(d: string): string[] {
  const tokens: string[] = [];
  const re = /([A-Za-z])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  for (const match of d.matchAll(re)) tokens.push(match[0]);
  return tokens;
}

const isCommand = (token: string | undefined): boolean => token !== undefined && /^[A-Za-z]$/.test(token);

function cubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const e = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + e * p3.x, y: a * p0.y + b * p1.y + c * p2.y + e * p3.y };
}

/** Flattens SVG path data (M, L, H, V, C, S, Z; absolute and relative) into a polyline in path units. */
export function flattenPath(d: string, samplesPerCurve = SAMPLES_PER_CURVE): Vec2[] {
  const tokens = tokenize(d);
  const points: Vec2[] = [];
  let i = 0;
  let command = "";
  let current: Vec2 = { x: 0, y: 0 };
  let start: Vec2 = { x: 0, y: 0 };
  let previousControl: Vec2 = { x: 0, y: 0 };
  let previousWasCubic = false;
  const num = (k: number): number => Number(tokens[k]);
  const emitCubic = (p1: Vec2, p2: Vec2, p3: Vec2): void => {
    for (let s = 1; s <= samplesPerCurve; s++) points.push(cubic(current, p1, p2, p3, s / samplesPerCurve));
    previousControl = p2;
    previousWasCubic = true;
    current = p3;
  };
  while (i < tokens.length) {
    if (isCommand(tokens[i])) {
      command = tokens[i];
      if (!"CcSs".includes(command)) previousWasCubic = false;
      i++;
      if (command === "Z" || command === "z") {
        current = start;
        points.push(current);
        continue;
      }
    }
    if (command === "") break;
    const relative = command === command.toLowerCase();
    const base = relative ? current : { x: 0, y: 0 };
    switch (command) {
      case "M":
      case "m":
        if (i + 1 >= tokens.length) return points;
        current = { x: base.x + num(i), y: base.y + num(i + 1) };
        start = current;
        points.push(current);
        i += 2;
        command = relative ? "l" : "L";
        break;
      case "L":
      case "l":
        if (i + 1 >= tokens.length) return points;
        current = { x: base.x + num(i), y: base.y + num(i + 1) };
        points.push(current);
        i += 2;
        break;
      case "H":
      case "h":
        current = { x: (relative ? current.x : 0) + num(i), y: current.y };
        points.push(current);
        i += 1;
        break;
      case "V":
      case "v":
        current = { x: current.x, y: (relative ? current.y : 0) + num(i) };
        points.push(current);
        i += 1;
        break;
      case "C":
      case "c":
        while (i + 5 < tokens.length && !isCommand(tokens[i])) {
          const b = relative ? current : { x: 0, y: 0 };
          emitCubic(
            { x: b.x + num(i), y: b.y + num(i + 1) },
            { x: b.x + num(i + 2), y: b.y + num(i + 3) },
            { x: b.x + num(i + 4), y: b.y + num(i + 5) },
          );
          i += 6;
        }
        break;
      case "S":
      case "s":
        while (i + 3 < tokens.length && !isCommand(tokens[i])) {
          const b = relative ? current : { x: 0, y: 0 };
          const p1 = previousWasCubic ? { x: 2 * current.x - previousControl.x, y: 2 * current.y - previousControl.y } : current;
          emitCubic(p1, { x: b.x + num(i), y: b.y + num(i + 1) }, { x: b.x + num(i + 2), y: b.y + num(i + 3) });
          i += 4;
        }
        break;
      default:
        i += 1; // Q/T/A are not used by KanjiVG
    }
  }
  return points;
}

/** Raw stroke polylines of a KanjiVG SVG in the unit square (y down), plus the raw path data. */
export function readKanjiVg(svgText: string): { strokes: Vec2[][]; rawPaths: string[] } {
  const strokes: Vec2[][] = [];
  const rawPaths: string[] = [];
  for (const tag of parsePathTags(svgText)) {
    const points = flattenPath(tag.d);
    if (points.length === 0) continue;
    strokes.push(points.map((p) => ({ x: p.x / KANJIVG_VIEWBOX, y: p.y / KANJIVG_VIEWBOX })));
    rawPaths.push(tag.d);
  }
  return { strokes, rawPaths };
}

/** Cleaned vertices are quantized to 8 bits over [-0.125, 1.125], so the shipped data equals the data
 *  the thresholds were measured on. */
export const QUANT_MIN = -0.125;
export const QUANT_MAX = 1.125;
export function quantize(v: number): number {
  const clamped = Math.min(Math.max(v, QUANT_MIN), QUANT_MAX);
  const byte = Math.round(((clamped - QUANT_MIN) / (QUANT_MAX - QUANT_MIN)) * 255);
  return (byte / 255) * (QUANT_MAX - QUANT_MIN) + QUANT_MIN;
}
