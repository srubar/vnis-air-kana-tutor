// Touch and mouse input through Pointer Events: pointer down/up map directly to pen
// down/up, positions are mapped from the on-screen writing square to unit coordinates.
import type { InputSource, Point, Stroke } from "../core/types.ts";
import type { StrokeStream } from "./strokeStream.ts";

export type SquareRect = { left: number; top: number; side: number };

export class PointerInput {
  enabled = true;
  private stroke: Stroke | null = null;
  private source: InputSource = "mouse";
  private pointerId: number | null = null;
  private readonly detach: () => void;

  constructor(private readonly element: HTMLElement, private readonly square: () => SquareRect, private readonly stream: StrokeStream) {
    const down = (e: PointerEvent): void => this.down(e);
    const move = (e: PointerEvent): void => this.move(e);
    const up = (e: PointerEvent): void => this.up(e);
    const cancel = (e: PointerEvent): void => this.cancel(e);
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", cancel);
    this.detach = () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", cancel);
    };
  }

  dispose(): void {
    this.detach();
  }

  private toPoint(e: { clientX: number; clientY: number; timeStamp: number }): Point {
    const host = this.element.getBoundingClientRect();
    const sq = this.square();
    return { x: (e.clientX - host.left - sq.left) / sq.side, y: (e.clientY - host.top - sq.top) / sq.side, t: e.timeStamp };
  }

  private down(e: PointerEvent): void {
    if (!this.enabled || this.pointerId !== null || e.button > 0) return;
    e.preventDefault();
    this.pointerId = e.pointerId;
    this.element.setPointerCapture(e.pointerId);
    this.source = e.pointerType === "mouse" ? "mouse" : "touch";
    const point = this.toPoint(e);
    this.stroke = [point];
    this.stream.emit({ type: "strokeStart", source: this.source, point });
  }

  private move(e: PointerEvent): void {
    if (!this.stroke || e.pointerId !== this.pointerId) return;
    e.preventDefault();
    const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
    for (const ev of events.length > 0 ? events : [e]) {
      const point = this.toPoint(ev);
      const last = this.stroke[this.stroke.length - 1];
      if (point.t <= last.t && point.x === last.x && point.y === last.y) continue;
      this.stroke.push(point);
      this.stream.emit({ type: "strokeMove", source: this.source, point });
    }
  }

  private up(e: PointerEvent): void {
    if (!this.stroke || e.pointerId !== this.pointerId) return;
    const stroke = this.stroke;
    this.stroke = null;
    this.pointerId = null;
    if (stroke.length < 2) stroke.push({ ...stroke[0], t: stroke[0].t + 1 });
    this.stream.emit({ type: "strokeEnd", source: this.source, stroke, raw: stroke });
  }

  private cancel(e: PointerEvent): void {
    if (e.pointerId !== this.pointerId) return;
    this.stroke = null;
    this.pointerId = null;
    this.stream.emit({ type: "strokeCancel", source: this.source });
  }
}
