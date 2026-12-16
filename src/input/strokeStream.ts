// The common stroke stream: air, touch and mouse all emit strokeStart / strokeMove /
// strokeEnd in writing-square units, so everything downstream is input-agnostic.
import type { InputSource, Point, Stroke } from "../core/types.ts";

export type StrokeEvent =
  | { type: "strokeStart"; source: InputSource; point: Point }
  | { type: "strokeMove"; source: InputSource; point: Point }
  /** `stroke` is what the matcher grades (air: smoothed + trimmed); `raw` is everything captured. */
  | { type: "strokeEnd"; source: InputSource; stroke: Stroke; raw: Stroke }
  | { type: "strokeCancel"; source: InputSource };

export type StrokeListener = (event: StrokeEvent) => void;

export class StrokeStream {
  private readonly listeners = new Set<StrokeListener>();

  on(listener: StrokeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: StrokeEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
