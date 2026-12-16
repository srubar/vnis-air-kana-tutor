// The writing stage: the writing square, the dimmed mirrored camera preview placed so the
// camera region lands exactly on the square, the ink canvas (live trail, cursor) and the SVG layer for
// reference glyphs and hints.
import type { Landmark, Point, Vec2 } from "../core/types.ts";
import { toViewPixels, videoPlacementForBox, type FrameMapping } from "../input/air/mapping.ts";
import type { SquareRect } from "../input/pointerInput.ts";
import { h, svg } from "./dom.ts";
import { BOX } from "./glyph.ts";

type InkStroke = { points: Vec2[]; color: string; fadeUntil?: number; fadeStart?: number };

const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

export class Stage {
  readonly root: HTMLDivElement;
  readonly video: HTMLVideoElement;
  readonly canvas: HTMLCanvasElement;
  readonly svgRoot: SVGSVGElement;
  readonly layers: { outline: SVGGElement; done: SVGGElement; review: SVGGElement; anim: SVGGElement; markers: SVGGElement };
  private readonly box: HTMLDivElement;
  private readonly ctx: CanvasRenderingContext2D;
  private square: SquareRect = { left: 0, top: 0, side: 100 };
  private strokes: InkStroke[] = [];
  private live: Vec2[] | null = null;
  private cursor: { p: Vec2; down: boolean } | null = null;
  private landmarks: { lm: Landmark[]; mapping: FrameMapping } | null = null;
  private videoScale = 1;
  private videoOffset = { x: 0, y: 0 };
  private dirty = true;
  airMode = false;
  showLandmarks = false;
  private resolvedInk = "#e8e6e3";

  constructor(private readonly mapping: () => FrameMapping | null) {
    this.video = h("video", { class: "stage-video", playsinline: true, muted: true, autoplay: true });
    this.canvas = h("canvas", { class: "stage-ink" });
    this.box = h("div", { class: "stage-box" });
    this.svgRoot = svg("svg", { class: "stage-svg", viewBox: `0 0 ${BOX} ${BOX}` });
    const group = (cls: string): SVGGElement => {
      const g = svg("g", { class: cls });
      this.svgRoot.append(g);
      return g;
    };
    this.layers = { outline: group("layer-outline"), done: group("layer-done"), review: group("layer-review"), anim: group("layer-anim"), markers: group("layer-markers") };
    this.root = h("div", { class: "stage" }, this.video, this.box, this.svgRoot, this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
    new ResizeObserver(() => this.layout()).observe(this.root);
    const loop = (): void => {
      this.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** The writing square relative to the stage (CSS px). */
  squareRect(): SquareRect {
    return this.square;
  }

  setAirMode(on: boolean): void {
    this.airMode = on;
    this.root.classList.toggle("air", on);
    this.layout();
  }

  layout(): void {
    const w = this.root.clientWidth;
    const hgt = this.root.clientHeight;
    const side = Math.max(80, Math.min(w, hgt) * 0.94);
    this.square = { left: (w - side) / 2, top: (hgt - side) / 2, side };
    for (const el of [this.box, this.svgRoot as unknown as HTMLElement]) {
      Object.assign(el.style, { left: `${this.square.left}px`, top: `${this.square.top}px`, width: `${side}px`, height: `${side}px` });
    }
    const dpr = devicePixelRatio || 1;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(hgt * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${hgt}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.resolvedInk = getComputedStyle(this.root).getPropertyValue("--ink").trim() || "#e8e6e3";
    this.placeVideo();
    this.dirty = true;
  }

  /** Places the (CSS-mirrored) video so the camera region covers the writing square exactly. */
  placeVideo(): void {
    const m = this.mapping();
    if (!this.airMode || !m) return;
    const placement = videoPlacementForBox(this.square, m);
    this.videoScale = placement.width / m.frameWidth;
    this.videoOffset = { x: placement.left, y: placement.top };
    Object.assign(this.video.style, { left: `${placement.left}px`, top: `${placement.top}px`, width: `${placement.width}px`, height: `${placement.height}px` });
  }

  private toStage(p: Vec2): Vec2 {
    return { x: this.square.left + p.x * this.square.side, y: this.square.top + p.y * this.square.side };
  }

  beginLive(p: Point): void {
    this.live = [p];
    this.dirty = true;
  }

  addLive(p: Point): void {
    this.live?.push(p);
    this.dirty = true;
  }

  endLive(): void {
    this.live = null;
    this.dirty = true;
  }

  /** A finished stroke that stays on the canvas (free mode). */
  keepStroke(points: Vec2[], color?: string): void {
    this.strokes.push({ points, color: color ?? this.resolvedInk });
    this.dirty = true;
  }

  /** A rejected stroke: shown in the error colour, fading out. */
  flashStroke(points: Vec2[], color: string, ms = 900): void {
    const now = performance.now();
    this.strokes.push({ points, color, fadeStart: now, fadeUntil: now + ms });
    this.dirty = true;
  }

  clearInk(): void {
    this.strokes = [];
    this.live = null;
    this.dirty = true;
  }

  setCursor(p: Vec2 | null, down = false): void {
    this.cursor = p ? { p, down } : null;
    this.dirty = true;
  }

  setLandmarks(lm: Landmark[] | null): void {
    const m = this.mapping();
    this.landmarks = lm && m ? { lm, mapping: m } : null;
    if (this.showLandmarks) this.dirty = true;
  }

  clearHints(): void {
    for (const layer of Object.values(this.layers)) layer.replaceChildren();
  }

  private render(): void {
    const now = performance.now();
    if (this.strokes.some((s) => s.fadeUntil !== undefined)) this.dirty = true;
    if (!this.dirty) return;
    this.dirty = false;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.root.clientWidth, this.root.clientHeight);
    const width = Math.max(3, this.square.side * 0.028);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    this.strokes = this.strokes.filter((s) => s.fadeUntil === undefined || s.fadeUntil > now);
    for (const s of this.strokes) {
      ctx.globalAlpha = s.fadeUntil !== undefined && s.fadeStart !== undefined ? Math.max(0, (s.fadeUntil - now) / (s.fadeUntil - s.fadeStart)) : 1;
      this.drawLine(s.points, s.color, width);
    }
    ctx.globalAlpha = 1;
    if (this.live) this.drawLine(this.live, this.resolvedInk, width);
    if (this.showLandmarks && this.landmarks) this.drawHand(this.landmarks.lm, this.landmarks.mapping);
    if (this.cursor) {
      const c = this.toStage(this.cursor.p);
      ctx.beginPath();
      ctx.arc(c.x, c.y, this.cursor.down ? width * 0.9 : width * 1.6, 0, Math.PI * 2);
      if (this.cursor.down) {
        ctx.fillStyle = "#ffb454";
        ctx.fill();
      } else {
        ctx.strokeStyle = "#7fd1ff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  private drawLine(points: Vec2[], color: string, width: number): void {
    if (points.length === 0) return;
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    const first = this.toStage(points[0]);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < points.length; i++) {
      const p = this.toStage(points[i]);
      ctx.lineTo(p.x, p.y);
    }
    if (points.length === 1) ctx.lineTo(first.x + 0.1, first.y);
    ctx.stroke();
  }

  private drawHand(lm: Landmark[], m: FrameMapping): void {
    const ctx = this.ctx;
    const toStage = (l: Landmark): Vec2 => {
      const v = toViewPixels(l.x, l.y, m);
      return { x: this.videoOffset.x + v.x * this.videoScale, y: this.videoOffset.y + v.y * this.videoScale };
    };
    ctx.strokeStyle = "rgba(127, 209, 255, 0.7)";
    ctx.lineWidth = 2;
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = toStage(lm[a]);
      const pb = toStage(lm[b]);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
    ctx.fillStyle = "#7fd1ff";
    for (const l of lm) {
      const p = toStage(l);
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
  }
}
