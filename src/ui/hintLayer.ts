// Hint tiers on the stage:
//   1 no hint · 2 faint outline of the whole character · 3 start marker + direction arrow of the next
//   stroke (+ ring on a missed bend) · 4 animate the next stroke · 5 animate the whole character
import type { Vec2 } from "../core/types.ts";
import type { KanaCharacter } from "../data/kanaStore.ts";
import { pointAt } from "../matcher/judge.ts";
import { svg } from "./dom.ts";
import { animateGlyph, animatePath, BOX, pathElement, toBox } from "./glyph.ts";
import type { Stage } from "./stage.ts";

export class HintLayer {
  private abort: AbortController | null = null;
  private shownTier = 1;
  private shownStroke = -1;

  constructor(private readonly stage: Stage) {}

  reset(): void {
    this.abort?.abort();
    this.abort = null;
    this.shownTier = 1;
    this.shownStroke = -1;
    this.stage.clearHints();
  }

  /** Shows the hints of `tier` for the expected stroke. Re-running for the same stroke and tier only
   *  updates the bend ring. */
  show(character: KanaCharacter, strokeIndex: number, tier: number, bendFraction: number | null = null): void {
    const { outline, markers, anim } = this.stage.layers;
    const changed = tier !== this.shownTier || strokeIndex !== this.shownStroke;
    if (changed) {
      this.abort?.abort();
      this.abort = new AbortController();
      outline.replaceChildren();
      markers.replaceChildren();
      anim.replaceChildren();
      this.shownTier = tier;
      this.shownStroke = strokeIndex;
      if (tier >= 2) for (const d of character.rawPaths) outline.append(pathElement(d, "hint-outline"));
      if (tier >= 3 && strokeIndex < character.samples.length) this.marker(character.samples[strokeIndex]);
      if (tier === 4 && strokeIndex < character.rawPaths.length) this.loopStroke(character.rawPaths[strokeIndex], this.abort.signal);
      if (tier >= 5) void this.animateCharacter(character, this.abort.signal);
    }
    markers.querySelectorAll(".hint-ring").forEach((r) => r.remove());
    if (tier >= 3 && bendFraction !== null && strokeIndex < character.samples.length) {
      const c = toBox(pointAt(character.samples[strokeIndex], bendFraction));
      markers.append(svg("circle", { cx: c.x, cy: c.y, r: 9, class: "hint-ring" }));
    }
  }

  /** Start dot and an arrow along the first part of the stroke. */
  private marker(stroke: Vec2[]): void {
    const start = toBox(stroke[0]);
    const ahead = toBox(pointAt(stroke, Math.min(0.25, 12 / (BOX * strokeLength(stroke)) + 0.12)));
    const { markers } = this.stage.layers;
    markers.append(svg("circle", { cx: start.x, cy: start.y, r: 3, class: "hint-start" }));
    const dx = ahead.x - start.x;
    const dy = ahead.y - start.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const tip = { x: start.x + ux * Math.max(len, 10), y: start.y + uy * Math.max(len, 10) };
    markers.append(svg("line", { x1: start.x, y1: start.y, x2: tip.x, y2: tip.y, class: "hint-arrow" }));
    const head = 4;
    markers.append(svg("polygon", {
      points: `${tip.x},${tip.y} ${tip.x - ux * head - uy * head * 0.7},${tip.y - uy * head + ux * head * 0.7} ${tip.x - ux * head + uy * head * 0.7},${tip.y - uy * head - ux * head * 0.7}`,
      class: "hint-arrowhead",
    }));
  }

  private async loopStroke(d: string, signal: AbortSignal): Promise<void> {
    const { anim } = this.stage.layers;
    while (!signal.aborted) {
      anim.replaceChildren();
      const path = pathElement(d, "hint-anim");
      anim.append(path);
      await animatePath(path, 900, signal);
      await new Promise((r) => setTimeout(r, 700));
    }
  }

  async animateCharacter(character: KanaCharacter, signal?: AbortSignal): Promise<void> {
    const { anim } = this.stage.layers;
    anim.replaceChildren();
    const g = svg("g");
    anim.append(g);
    await animateGlyph(g, character.rawPaths, "hint-anim", signal);
  }
}

function strokeLength(stroke: Vec2[]): number {
  let total = 0;
  for (let i = 1; i < stroke.length; i++) total += Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y);
  return total || 1;
}
