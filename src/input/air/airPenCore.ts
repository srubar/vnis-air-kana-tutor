// The air pen as a pure state machine: landmarks in, stroke events out. No DOM and no
// clock — time comes with every frame — so the replay harness and the tests run exactly the code the
// app runs.
//
// Per frame: landmarks → view pixels (mirrored) → PenDetector (with its hysteresis) → debounce →
// One Euro smoothing of the pointer → writing-square units. A tracking gap shorter than lost_hand_ms
// is bridged by interpolation; a longer one ends the stroke. When a stroke ends, the first and last
// pen_trim_ms are dropped (the hand moves while the gesture changes).
import type { Landmark, Point, Stroke, Vec2 } from "../../core/types.ts";
import type { Config } from "../../core/config.ts";
import { debugEnabled, dlog } from "../../core/debugLog.ts";
import { distance, polylineLength } from "../../core/geometry.ts";
import { Debouncer } from "./debounce.ts";
import { OneEuroFilter2D } from "./oneEuro.ts";
import type { PenDetector, PenReading } from "./penDetectors.ts";
import { toViewPixels, viewPixelsToUnit, type FrameMapping } from "./mapping.ts";

export type AirFrame = {
  /** ms, monotonic (performance.now() or the video frame time). */
  t: number;
  /** 21 MediaPipe landmarks normalised to the unmirrored camera frame, or null when no hand. */
  landmarks: Landmark[] | null;
};

export type PenEvent =
  | { type: "start"; point: Point }
  | { type: "move"; point: Point }
  | { type: "end"; stroke: Stroke; raw: Stroke; reason: "penUp" | "handLost" | "flush" }
  | { type: "cancel"; reason: string };

export type FrameTelemetry = {
  t: number;
  /** Raw landmarks before any processing: 21 × (x, y, z), or null. */
  landmarks: number[] | null;
  signal: number | null;
  detail?: Record<string, number>;
  rawDown: boolean | null;
  down: boolean;
};

export type AirPenOutput = {
  events: PenEvent[];
  /** Smoothed pointer in writing-square units, null without a hand. */
  cursor: { x: number; y: number; down: boolean } | null;
  telemetry: FrameTelemetry;
};

/** Spacing of the points inserted across a bridged tracking gap. */
const BRIDGE_STEP_MS = 33;

export function flattenLandmarks(landmarks: readonly Landmark[]): number[] {
  const flat: number[] = [];
  for (const l of landmarks) flat.push(l.x, l.y, l.z);
  return flat;
}

export function unflattenLandmarks(flat: readonly number[]): Landmark[] {
  const result: Landmark[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) result.push({ x: flat[i], y: flat[i + 1], z: flat[i + 2] });
  return result;
}

/** Drops the first and last `trimMs` of a stroke; keeps it whole if that would leave < 2 points. */
export function trimStroke(stroke: Stroke, trimMs: number): Stroke {
  if (trimMs <= 0 || stroke.length < 2) return stroke;
  const from = stroke[0].t + trimMs;
  const to = stroke[stroke.length - 1].t - trimMs;
  const trimmed = stroke.filter((p) => p.t >= from && p.t <= to);
  return trimmed.length >= 2 ? trimmed : stroke;
}

export class AirPenCore {
  private readonly debouncer: Debouncer;
  private readonly filter: OneEuroFilter2D;
  private stroke: Stroke | null = null;
  private lastSeenT: number | null = null;
  // Debug trace state: last raw detector state, frames the raw state has disagreed with the debounced
  // one, whether the hand is currently missing / the lost-hand reset already ran, and the unsmoothed
  // pointer path of the stroke in progress (to measure how much One Euro smoothed).
  private lastRaw = false;
  private divergentFrames = 0;
  private handMissing = false;
  private lostReset = false;
  private rawPathLength = 0;
  private lastRawUnit: Vec2 | null = null;

  constructor(
    readonly detector: PenDetector,
    private readonly config: () => Config,
    private readonly mapping: () => FrameMapping,
  ) {
    this.debouncer = new Debouncer(() => this.config().debounce_frames);
    const c = config();
    this.filter = new OneEuroFilter2D({ minCutoff: c.one_euro_min_cutoff, beta: c.one_euro_beta, dCutoff: c.one_euro_d_cutoff });
  }

  get drawing(): boolean {
    return this.stroke !== null;
  }

  step(frame: AirFrame): AirPenOutput {
    const c = this.config();
    this.filter.setParams({ minCutoff: c.one_euro_min_cutoff, beta: c.one_euro_beta, dCutoff: c.one_euro_d_cutoff });
    const events: PenEvent[] = [];
    const telemetry: FrameTelemetry = {
      t: frame.t,
      landmarks: frame.landmarks ? flattenLandmarks(frame.landmarks) : null,
      signal: null,
      rawDown: null,
      down: this.debouncer.state,
    };

    if (!frame.landmarks || frame.landmarks.length < 21) {
      const gap = this.lastSeenT === null ? Infinity : frame.t - this.lastSeenT;
      if (!this.handMissing && this.lastSeenT !== null) dlog("pen", frame.t, "hand lost", { drawing: this.stroke !== null });
      this.handMissing = true;
      if (gap > c.lost_hand_ms) {
        if (!this.lostReset && this.lastSeenT !== null) {
          dlog("pen", frame.t, "hand lost too long: pen up", { gapMs: gap, lost_hand_ms: c.lost_hand_ms, drawing: this.stroke !== null });
        }
        this.lostReset = true;
        if (this.stroke) events.push(this.finish("handLost", frame.t));
        this.debouncer.force(false);
        this.detector.reset();
        this.filter.reset();
        this.lastRaw = false;
        this.divergentFrames = 0;
      }
      telemetry.down = this.debouncer.state;
      return { events, cursor: null, telemetry };
    }

    const m = this.mapping();
    const gapBefore = this.lastSeenT === null ? 0 : frame.t - this.lastSeenT;
    if (this.handMissing) dlog("pen", frame.t, "hand regained", { gapMs: gapBefore, drawing: this.stroke !== null });
    this.handMissing = false;
    this.lostReset = false;
    this.lastSeenT = frame.t;
    const pixels: Landmark[] = frame.landmarks.map((l) => ({ ...toViewPixels(l.x, l.y, m), z: l.z }));
    const reading = this.detector.update(pixels, frame.t);
    const wasDown = this.debouncer.state;
    const down = this.debouncer.update(reading.down);
    this.tracePenState(frame.t, reading, wasDown, down);
    const smoothed = this.filter.filter(reading.pointer.x, reading.pointer.y, frame.t);
    const unit = viewPixelsToUnit(smoothed, m);
    const rawUnit = viewPixelsToUnit(reading.pointer, m);
    const point: Point = { x: unit.x, y: unit.y, t: frame.t };
    telemetry.signal = reading.signal;
    telemetry.detail = reading.detail;
    telemetry.rawDown = reading.down;
    telemetry.down = down;

    if (down && !this.stroke) {
      this.stroke = [point];
      this.rawPathLength = 0;
      this.lastRawUnit = rawUnit;
      events.push({ type: "start", point });
    } else if (down && this.stroke) {
      const last = this.stroke[this.stroke.length - 1];
      if (gapBefore > 2 * BRIDGE_STEP_MS) {
        // Tracking dropped out briefly: bridge the gap with evenly timed interpolated points.
        const before = this.stroke.length;
        for (let t = last.t + BRIDGE_STEP_MS; t < frame.t; t += BRIDGE_STEP_MS) {
          const f = (t - last.t) / (frame.t - last.t);
          const bridged = { x: last.x + (point.x - last.x) * f, y: last.y + (point.y - last.y) * f, t };
          this.stroke.push(bridged);
          events.push({ type: "move", point: bridged });
        }
        dlog("pen", frame.t, "bridged gap", { gapMs: gapBefore, points: this.stroke.length - before, jump: distance(last, point) });
      }
      this.stroke.push(point);
      if (this.lastRawUnit) this.rawPathLength += distance(this.lastRawUnit, rawUnit);
      this.lastRawUnit = rawUnit;
      events.push({ type: "move", point });
    } else if (!down && this.stroke) {
      events.push(this.finish("penUp", frame.t));
    }
    return { events, cursor: { x: unit.x, y: unit.y, down }, telemetry };
  }

  /** Ends a stroke in progress (e.g. the attempt is being submitted). */
  flush(): PenEvent[] {
    return this.stroke ? [this.finish("flush")] : [];
  }

  reset(): void {
    this.stroke = null;
    this.lastSeenT = null;
    this.lastRaw = false;
    this.divergentFrames = 0;
    this.handMissing = false;
    this.lostReset = false;
    this.debouncer.force(false);
    this.detector.reset();
    this.filter.reset();
  }

  /** `t`: the frame that ended the stroke (debug trace); a flush uses the stroke's last point. */
  private finish(reason: "penUp" | "handLost" | "flush", t?: number): PenEvent {
    const raw = this.stroke ?? [];
    this.stroke = null;
    t ??= raw.length > 0 ? raw[raw.length - 1].t : undefined;
    if (raw.length < 2) {
      dlog("pen", t, "stroke cancelled: too short", { reason, points: raw.length });
      return { type: "cancel", reason: "too short" };
    }
    const trimMs = this.config().pen_trim_ms;
    const stroke = trimStroke(raw, trimMs);
    if (debugEnabled("pen")) {
      const length = polylineLength(raw);
      const trimmedLength = polylineLength(stroke);
      dlog("pen", t, `stroke end (${reason})`, {
        points: raw.length,
        durationMs: raw[raw.length - 1].t - raw[0].t,
        length,
        trimMs,
        trimmedPoints: raw.length - stroke.length,
        trimmedLength: length - trimmedLength,
        trimSkipped: stroke === raw && trimMs > 0,
        rawPointerLength: this.rawPathLength,
        // < 1: One Euro shortened the path (removed jitter); far below 1 may mean lag cutting corners.
        smoothRatio: this.rawPathLength > 0 ? length / this.rawPathLength : null,
      });
    }
    return { type: "end", stroke, raw, reason };
  }

  /** Debug trace of the pen state: raw detector flips, accepted (debounced) changes with their latency,
   *  and flickers the debounce swallowed. */
  private tracePenState(t: number, reading: PenReading, wasDown: boolean, down: boolean): void {
    if (!debugEnabled("pen")) return;
    if (reading.down !== this.lastRaw) {
      dlog("pen", t, `raw ${reading.down ? "down" : "up"}`, {
        detector: this.detector.id, signal: reading.signal, ...reading.detail,
        on: reading.thresholds?.on ?? null, off: reading.thresholds?.off ?? null,
      });
    }
    this.lastRaw = reading.down;
    if (down !== wasDown) {
      dlog("pen", t, `pen ${down ? "DOWN" : "UP"}`, { latencyFrames: this.divergentFrames + 1, signal: reading.signal });
      this.divergentFrames = 0;
    } else if (reading.down !== wasDown) {
      this.divergentFrames++;
    } else if (this.divergentFrames > 0) {
      dlog("pen", t, `flicker swallowed by debounce (raw ${wasDown ? "up" : "down"})`, { frames: this.divergentFrames, debounce_frames: this.config().debounce_frames });
      this.divergentFrames = 0;
    }
  }
}
