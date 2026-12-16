// Pen up/down from hand landmarks. Every detector works on landmarks in camera-frame
// pixels (so distances are not skewed by the frame's aspect ratio), applies hysteresis on its signal
// (separate on/off thresholds) and returns the pointer in the same pixel space. Debounce, smoothing
// and mapping to the writing square are common to all detectors and live in airPenCore.
import type { Landmark, PenDetectorId, Vec2 } from "../../core/types.ts";
import type { Config } from "../../core/config.ts";
import { distance } from "../../core/geometry.ts";

export type PenReading = {
  down: boolean;
  pointer: Vec2;
  /** The raw quantity the decision is made on (logged for tuning). */
  signal: number;
  detail?: Record<string, number>;
  /** The hysteresis thresholds the signal is compared with (debug trace). */
  thresholds?: { on: number; off: number };
};

export interface PenDetector {
  readonly id: PenDetectorId;
  update(landmarks: readonly Landmark[], t: number): PenReading;
  reset(): void;
}

export const WRIST = 0;
export const THUMB_TIP = 4;
export const INDEX_PIP = 6;
export const INDEX_TIP = 8;
export const MIDDLE_MCP = 9;
export const MIDDLE_PIP = 10;
export const MIDDLE_TIP = 12;

/** Hand size: wrist to middle-finger base, the scale every ratio is normalised by. */
export const handSize = (lm: readonly Landmark[]): number => Math.max(distance(lm[WRIST], lm[MIDDLE_MCP]), 1e-6);

/** Two-threshold switch. `activeBelow`: active when the signal drops below `on`, released above `off`. */
export class Hysteresis {
  active = false;

  constructor(private readonly activeBelow: boolean) {}

  update(signal: number, on: number, off: number): boolean {
    if (this.activeBelow) {
      if (!this.active && signal < on) this.active = true;
      else if (this.active && signal > off) this.active = false;
    } else {
      if (!this.active && signal > on) this.active = true;
      else if (this.active && signal < off) this.active = false;
    }
    return this.active;
  }

  reset(): void {
    this.active = false;
  }
}

/** Pinch: thumb tip to index tip distance divided by hand size. Pen down below pinch_on, up above
 *  pinch_off. Pointer = thumb–index midpoint (steadier while the fingers close) or the index tip. */
export class PinchDetector implements PenDetector {
  readonly id = "pinch" as const;
  private readonly switch = new Hysteresis(true);

  constructor(private readonly config: () => Config) {}

  update(lm: readonly Landmark[]): PenReading {
    const c = this.config();
    const ratio = distance(lm[THUMB_TIP], lm[INDEX_TIP]) / handSize(lm);
    const down = this.switch.update(ratio, c.pinch_on, c.pinch_off);
    const tip = lm[INDEX_TIP];
    const pointer = c.pinch_pointer === "tip" ? { x: tip.x, y: tip.y } : { x: (lm[THUMB_TIP].x + tip.x) / 2, y: (lm[THUMB_TIP].y + tip.y) / 2 };
    return { down, pointer, signal: ratio, thresholds: { on: c.pinch_on, off: c.pinch_off } };
  }

  reset(): void {
    this.switch.reset();
  }
}

/** How far a finger is extended: (tip–wrist − PIP–wrist) / hand size. */
export const extension = (lm: readonly Landmark[], tip: number, pip: number): number =>
  (distance(lm[tip], lm[WRIST]) - distance(lm[pip], lm[WRIST])) / handSize(lm);

/** Two-finger: index up = draw, index + middle up = hover. Pointer = index tip. */
export class TwoFingerDetector implements PenDetector {
  readonly id = "twoFinger" as const;
  private readonly index = new Hysteresis(false);
  private readonly middle = new Hysteresis(false);

  constructor(private readonly config: () => Config) {}

  update(lm: readonly Landmark[]): PenReading {
    const c = this.config();
    const indexExt = extension(lm, INDEX_TIP, INDEX_PIP);
    const middleExt = extension(lm, MIDDLE_TIP, MIDDLE_PIP);
    const indexUp = this.index.update(indexExt, c.finger_extended_on, c.finger_extended_off);
    const middleUp = this.middle.update(middleExt, c.finger_extended_on, c.finger_extended_off);
    return {
      down: indexUp && !middleUp,
      pointer: { x: lm[INDEX_TIP].x, y: lm[INDEX_TIP].y },
      signal: indexExt - middleExt,
      detail: { index: indexExt, middle: middleExt },
      thresholds: { on: c.finger_extended_on, off: c.finger_extended_off },
    };
  }

  reset(): void {
    this.index.reset();
    this.middle.reset();
  }
}

/** Override (debug baseline): spacebar held / screen touched = pen down, index tip draws. Separates
 *  tracking quality from gesture quality. */
export class OverrideDetector implements PenDetector {
  readonly id = "override" as const;
  pressed = false;

  update(lm: readonly Landmark[]): PenReading {
    return { down: this.pressed, pointer: { x: lm[INDEX_TIP].x, y: lm[INDEX_TIP].y }, signal: this.pressed ? 1 : 0 };
  }

  reset(): void {
    // The pressed flag belongs to the keyboard/touch, not to the hand: it survives a reset.
  }
}

export function createDetector(id: PenDetectorId, config: () => Config): PenDetector {
  switch (id) {
    case "pinch":
      return new PinchDetector(config);
    case "twoFinger":
      return new TwoFingerDetector(config);
    case "override":
      return new OverrideDetector();
  }
}
