// Writing-square mapping: a fixed square region of the camera frame maps onto the writing
// square, so the stroke appears under the finger. Region size and centre are adjustable (slider,
// two-corner calibration). x is mirrored for the front camera so movement feels natural.
// All functions are pure; the region is stored in the config table (region_size/cx/cy).
import type { Vec2 } from "../../core/types.ts";

export type FrameMapping = {
  /** Camera frame size in pixels. */
  frameWidth: number;
  frameHeight: number;
  /** Region centre in the (mirrored) view, fractions of frame width / height. */
  cx: number;
  cy: number;
  /** Region side as a fraction of the shorter frame side. */
  size: number;
  mirror: boolean;
};

/** Normalised landmark (0..1, unmirrored camera frame) → camera-frame pixels of the displayed view. */
export function toViewPixels(x: number, y: number, m: FrameMapping): Vec2 {
  return { x: (m.mirror ? 1 - x : x) * m.frameWidth, y: y * m.frameHeight };
}

/** Region rectangle in view pixels. */
export function regionRect(m: FrameMapping): { left: number; top: number; side: number } {
  const side = m.size * Math.min(m.frameWidth, m.frameHeight);
  return { left: m.cx * m.frameWidth - side / 2, top: m.cy * m.frameHeight - side / 2, side };
}

/** View pixels → writing-square units (not clamped: overshoot is kept). */
export function viewPixelsToUnit(p: Vec2, m: FrameMapping): Vec2 {
  const r = regionRect(m);
  return { x: (p.x - r.left) / r.side, y: (p.y - r.top) / r.side };
}

/** Writing-square units → view pixels (to draw the cursor or calibration targets). */
export function unitToViewPixels(p: Vec2, m: FrameMapping): Vec2 {
  const r = regionRect(m);
  return { x: r.left + p.x * r.side, y: r.top + p.y * r.side };
}

/** Two-corner calibration: the pointer positions (view pixels) when the learner touched the top-left
 *  and the bottom-right corner of the on-screen box. Returns the new region centre and size. */
export function calibrate(topLeft: Vec2, bottomRight: Vec2, m: FrameMapping): { cx: number; cy: number; size: number } {
  const side = (Math.abs(bottomRight.x - topLeft.x) + Math.abs(bottomRight.y - topLeft.y)) / 2;
  return {
    cx: (topLeft.x + bottomRight.x) / 2 / m.frameWidth,
    cy: (topLeft.y + bottomRight.y) / 2 / m.frameHeight,
    size: side / Math.min(m.frameWidth, m.frameHeight),
  };
}

/** Where to put the video element so the region lands exactly on the on-screen box (box in CSS px).
 *  The video is drawn mirrored by CSS when `mirror` is set; this gives its unmirrored layout box. */
export function videoPlacementForBox(box: { left: number; top: number; side: number }, m: FrameMapping): { left: number; top: number; width: number; height: number } {
  const r = regionRect(m);
  const scale = box.side / r.side;
  return {
    left: box.left - r.left * scale,
    top: box.top - r.top * scale,
    width: m.frameWidth * scale,
    height: m.frameHeight * scale,
  };
}
