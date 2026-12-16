// Air pen pieces driven by synthetic landmark sequences: detectors with hysteresis, debounce, lost-hand
// bridging, transition trim, mapping and the One Euro filter.
import { describe, expect, it } from "vitest";
import { defaults, type Config } from "../../src/core/config.ts";
import type { Landmark } from "../../src/core/types.ts";
import { AirPenCore, trimStroke, type AirFrame, type PenEvent } from "../../src/input/air/airPenCore.ts";
import { OneEuroFilter } from "../../src/input/air/oneEuro.ts";
import { OverrideDetector, PinchDetector, TwoFingerDetector, type PenDetector } from "../../src/input/air/penDetectors.ts";
import { calibrate, regionRect, toViewPixels, unitToViewPixels, viewPixelsToUnit, videoPlacementForBox, type FrameMapping } from "../../src/input/air/mapping.ts";

const W = 640;
const H = 480;
const mapping: FrameMapping = { frameWidth: W, frameHeight: H, cx: 0.5, cy: 0.5, size: 0.6, mirror: true };

type HandPose = { x: number; y: number; size?: number; pinch?: number; index?: boolean; middle?: boolean };

/** A synthetic right hand (pixels → normalised): wrist below the middle-finger base by `size`. */
function hand(pose: HandPose): Landmark[] {
  const s = pose.size ?? 120;
  const at = (dx: number, dy: number): Landmark => ({ x: (pose.x + dx * s) / W, y: (pose.y + dy * s) / H, z: 0 });
  const lm: Landmark[] = Array.from({ length: 21 }, () => at(0, 1));
  lm[0] = at(0, 1); // wrist
  lm[9] = at(0, 0); // middle MCP
  lm[6] = at(-0.15, -0.45); // index PIP
  lm[8] = pose.index === false ? at(-0.15, -0.1) : at(-0.2, -0.95); // index tip
  lm[10] = at(0, -0.5); // middle PIP
  lm[12] = pose.middle ? at(0, -1.05) : at(0, -0.1); // middle tip
  const tip = lm[8];
  const gap = (pose.pinch ?? 1) * s;
  lm[4] = { x: tip.x + gap / W, y: tip.y, z: 0 }; // thumb tip `pinch` hand sizes right of the index tip
  return lm;
}

function run(core: AirPenCore, frames: AirFrame[]): PenEvent[] {
  return frames.flatMap((f) => core.step(f).events);
}

const config = (overrides: Partial<Config> = {}): (() => Config) => () => ({ ...defaults(), ...overrides });
const pinchCore = (overrides: Partial<Config> = {}): AirPenCore => new AirPenCore(new PinchDetector(config(overrides)), config(overrides), () => mapping);

/** 30 fps frames along a horizontal line with a pinch ratio per frame. */
function pinchFrames(ratios: number[], startT = 0): AirFrame[] {
  return ratios.map((pinch, i) => ({ t: startT + i * 33, landmarks: hand({ x: 250 + i * 4, y: 260, pinch }) }));
}

const ends = (events: PenEvent[]) => events.filter((e): e is Extract<PenEvent, { type: "end" }> => e.type === "end");

describe("pinch detector", () => {
  it("draws one stroke while pinched", () => {
    const events = run(pinchCore(), pinchFrames([0.8, 0.8, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.8, 0.8, 0.8]));
    expect(events.filter((e) => e.type === "start")).toHaveLength(1);
    expect(ends(events)).toHaveLength(1);
    expect(ends(events)[0].reason).toBe("penUp");
  });

  it("holds its state between the on and off thresholds (hysteresis)", () => {
    const d = new PinchDetector(config());
    const at = (pinch: number) => d.update(hand({ x: 300, y: 300, pinch }).map((l) => ({ x: l.x * W, y: l.y * H, z: 0 })));
    expect(at(0.3).down).toBe(false);
    expect(at(0.2).down).toBe(true);
    expect(at(0.3).down).toBe(true);
    expect(at(0.45).down).toBe(false);
    expect(at(0.2).signal).toBeCloseTo(0.2, 2);
  });

  it("ignores a one-frame flicker (debounce)", () => {
    const flickerOn = run(pinchCore(), pinchFrames([0.8, 0.1, 0.8, 0.8, 0.8]));
    expect(flickerOn.filter((e) => e.type === "start")).toHaveLength(0);
    const flickerOff = run(pinchCore(), pinchFrames([0.1, 0.1, 0.1, 0.1, 0.8, 0.1, 0.1, 0.1, 0.1, 0.8, 0.8]));
    expect(ends(flickerOff)).toHaveLength(1);
  });

  it("uses the thumb–index midpoint or the tip as pointer", () => {
    const lm = hand({ x: 300, y: 300, pinch: 0.2 }).map((l) => ({ x: l.x * W, y: l.y * H, z: 0 }));
    const mid = new PinchDetector(config()).update(lm).pointer;
    const tip = new PinchDetector(config({ pinch_pointer: "tip" })).update(lm).pointer;
    expect(tip.x).toBeCloseTo(lm[8].x, 5);
    expect(mid.x).toBeCloseTo((lm[8].x + lm[4].x) / 2, 5);
  });
});

describe("two-finger detector", () => {
  it("index up draws, index + middle up hovers", () => {
    const d: PenDetector = new TwoFingerDetector(config());
    const px = (lm: Landmark[]) => lm.map((l) => ({ x: l.x * W, y: l.y * H, z: 0 }));
    expect(d.update(px(hand({ x: 300, y: 300, middle: false })), 0).down).toBe(true);
    expect(d.update(px(hand({ x: 300, y: 300, middle: true })), 33).down).toBe(false);
    expect(d.update(px(hand({ x: 300, y: 300, index: false })), 66).down).toBe(false);
  });
});

describe("override detector", () => {
  it("follows the external pressed flag", () => {
    const d = new OverrideDetector();
    const lm = hand({ x: 300, y: 300 });
    expect(d.update(lm).down).toBe(false);
    d.pressed = true;
    expect(d.update(lm).down).toBe(true);
  });
});

describe("lost hand", () => {
  it("bridges a short gap within one stroke", () => {
    const core = pinchCore();
    const frames = pinchFrames(Array(10).fill(0.1));
    const gapEnd = frames[frames.length - 1].t;
    const events = run(core, [
      ...frames,
      { t: gapEnd + 40, landmarks: null },
      { t: gapEnd + 80, landmarks: null },
      ...pinchFrames(Array(5).fill(0.1), gapEnd + 120),
      ...pinchFrames([0.8, 0.8, 0.8], gapEnd + 300),
    ]);
    expect(events.filter((e) => e.type === "start")).toHaveLength(1);
    const end = ends(events)[0];
    const gaps = end.raw.slice(1).map((p, i) => p.t - end.raw[i].t);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(66);
  });

  it("ends the stroke after a long gap", () => {
    const core = pinchCore();
    const frames = pinchFrames(Array(10).fill(0.1));
    const last = frames[frames.length - 1].t;
    const events = run(core, [...frames, { t: last + 100, landmarks: null }, { t: last + 200, landmarks: null }]);
    expect(ends(events)).toHaveLength(1);
    expect(ends(events)[0].reason).toBe("handLost");
  });
});

describe("transition trim", () => {
  it("drops pen_trim_ms from both ends", () => {
    const stroke = Array.from({ length: 31 }, (_, i) => ({ x: i / 30, y: 0.5, t: i * 33 }));
    const trimmed = trimStroke(stroke, 60);
    expect(trimmed[0].t).toBeGreaterThanOrEqual(60);
    expect(trimmed[trimmed.length - 1].t).toBeLessThanOrEqual(30 * 33 - 60);
    expect(trimStroke(stroke.slice(0, 3), 60)).toHaveLength(3);
  });

  it("is applied to air strokes", () => {
    const events = run(pinchCore(), pinchFrames([0.8, ...Array(20).fill(0.1), 0.8, 0.8]));
    const end = ends(events)[0];
    expect(end.stroke.length).toBeLessThan(end.raw.length);
    expect(end.stroke[0].t - end.raw[0].t).toBeGreaterThanOrEqual(60);
  });
});

describe("mapping", () => {
  it("maps the region centre to the square centre and mirrors x", () => {
    const centre = viewPixelsToUnit(toViewPixels(0.5, 0.5, mapping), mapping);
    expect(centre.x).toBeCloseTo(0.5);
    expect(centre.y).toBeCloseTo(0.5);
    const rightInCamera = viewPixelsToUnit(toViewPixels(0.6, 0.5, mapping), mapping);
    expect(rightInCamera.x).toBeLessThan(0.5);
    expect(regionRect(mapping).side).toBeCloseTo(0.6 * 480);
  });

  it("round-trips and calibrates from two corners", () => {
    const tl = unitToViewPixels({ x: 0, y: 0 }, mapping);
    const br = unitToViewPixels({ x: 1, y: 1 }, mapping);
    const result = calibrate(tl, br, mapping);
    expect(result.cx).toBeCloseTo(0.5);
    expect(result.cy).toBeCloseTo(0.5);
    expect(result.size).toBeCloseTo(0.6);
  });

  it("places the video so the region lands on the box", () => {
    const box = { left: 10, top: 20, side: 300 };
    const v = videoPlacementForBox(box, mapping);
    const r = regionRect(mapping);
    const scale = v.width / W;
    expect(v.left + r.left * scale).toBeCloseTo(box.left);
    expect(v.top + r.top * scale).toBeCloseTo(box.top);
    expect(r.side * scale).toBeCloseTo(box.side);
  });
});

describe("One Euro filter", () => {
  it("passes a constant through and smooths jitter", () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0.01, dCutoff: 1 });
    for (let i = 0; i < 10; i++) expect(f.filter(5, i * 33)).toBeCloseTo(5);
    const g = new OneEuroFilter({ minCutoff: 1, beta: 0.01, dCutoff: 1 });
    let rawVar = 0;
    let filteredVar = 0;
    for (let i = 0; i < 200; i++) {
      const raw = 100 + (i % 2 === 0 ? 3 : -3);
      const out = g.filter(raw, i * 33);
      if (i > 20) {
        rawVar += (raw - 100) ** 2;
        filteredVar += (out - 100) ** 2;
      }
    }
    expect(filteredVar).toBeLessThan(rawVar / 4);
  });
});
