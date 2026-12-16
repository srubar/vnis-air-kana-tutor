// DOM side of the air pen: camera + tracker feed AirPenCore, whose events go into the common stroke
// stream. Everything that decides anything lives in the pure AirPenCore.
import type { Config } from "../../core/config.ts";
import { debugEnabled, dlog } from "../../core/debugLog.ts";
import type { PenDetectorId } from "../../core/types.ts";
import type { StrokeStream } from "../strokeStream.ts";
import { AirPenCore, type AirPenOutput, type FrameTelemetry } from "./airPenCore.ts";
import { startCamera, stopCamera } from "./camera.ts";
import { createDetector, OverrideDetector } from "./penDetectors.ts";
import type { FrameMapping } from "./mapping.ts";
import { HandTracker, type TrackerFrame } from "./tracker.ts";

const TRACKER_REPORT_MS = 2000;

export type AirPenListener = {
  /** Every processed frame (cursor, telemetry, raw landmarks for the overlay). */
  onFrame?: (out: AirPenOutput, frame: TrackerFrame) => void;
  onTelemetry?: (telemetry: FrameTelemetry) => void;
};

export class AirPen {
  readonly tracker = new HandTracker();
  core: AirPenCore | null = null;
  detectorId: PenDetectorId;
  running = false;
  private initialised = false;
  enabled = true;
  /** Debug trace: tracker health reported every TRACKER_REPORT_MS. */
  private report = { since: 0, frames: 0, hands: 0, lastT: 0, maxGapMs: 0, lastError: null as string | null };

  constructor(
    readonly video: HTMLVideoElement,
    private readonly config: () => Config,
    private readonly stream: StrokeStream,
    private readonly listener: AirPenListener,
    detectorId: PenDetectorId,
  ) {
    this.detectorId = detectorId;
  }

  mapping(): FrameMapping {
    const c = this.config();
    return {
      frameWidth: this.video.videoWidth || 640,
      frameHeight: this.video.videoHeight || 480,
      cx: c.region_cx,
      cy: c.region_cy,
      size: c.region_size,
      mirror: true,
    };
  }

  async start(): Promise<void> {
    if (this.running) return;
    await startCamera(this.video);
    if (!this.initialised) {
      await this.tracker.init();
      this.initialised = true;
    }
    this.setDetector(this.detectorId);
    this.running = true;
    this.report = { since: 0, frames: 0, hands: 0, lastT: 0, maxGapMs: 0, lastError: this.tracker.lastError };
    const m = this.mapping();
    dlog("tracker", performance.now(), "started", { delegate: this.tracker.delegate, frameWidth: m.frameWidth, frameHeight: m.frameHeight, detector: this.detectorId });
    this.tracker.start(this.video, (frame) => this.onTrackerFrame(frame));
  }

  stop(): void {
    this.flush();
    this.tracker.stop();
    stopCamera(this.video);
    this.running = false;
  }

  setDetector(id: PenDetectorId): void {
    this.flush();
    this.detectorId = id;
    dlog("pen", performance.now(), "detector set", { detector: id });
    this.core = new AirPenCore(createDetector(id, this.config), this.config, () => this.mapping());
  }

  /** Spacebar / touch for the override detector. */
  setOverridePressed(pressed: boolean): void {
    const detector = this.core?.detector;
    if (detector instanceof OverrideDetector) detector.pressed = pressed;
  }

  /** Ends a stroke in progress (attempt submitted, mode switched). */
  flush(): void {
    if (!this.core) return;
    for (const e of this.core.flush()) {
      if (e.type === "end") this.stream.emit({ type: "strokeEnd", source: "air", stroke: e.stroke, raw: e.raw });
    }
  }

  private onTrackerFrame(frame: TrackerFrame): void {
    if (!this.core) return;
    const out = this.core.step({ t: frame.t, landmarks: frame.landmarks });
    if (debugEnabled("tracker")) this.traceTracker(frame);
    this.listener.onTelemetry?.(out.telemetry);
    this.listener.onFrame?.(out, frame);
    if (!this.enabled) return;
    for (const e of out.events) {
      if (e.type === "start") this.stream.emit({ type: "strokeStart", source: "air", point: e.point });
      else if (e.type === "move") this.stream.emit({ type: "strokeMove", source: "air", point: e.point });
      else if (e.type === "end") this.stream.emit({ type: "strokeEnd", source: "air", stroke: e.stroke, raw: e.raw });
      else this.stream.emit({ type: "strokeCancel", source: "air" });
    }
  }

  /** Tracker health for the debug trace: fps, hand-present ratio and the longest frame gap per window. */
  private traceTracker(frame: TrackerFrame): void {
    const r = this.report;
    if (r.frames === 0) r.since = frame.t;
    else r.maxGapMs = Math.max(r.maxGapMs, frame.t - r.lastT);
    r.frames++;
    if (frame.landmarks) r.hands++;
    r.lastT = frame.t;
    if (this.tracker.lastError !== r.lastError) {
      r.lastError = this.tracker.lastError;
      dlog("tracker", frame.t, "error", { error: r.lastError });
    }
    const span = frame.t - r.since;
    if (span < TRACKER_REPORT_MS) return;
    dlog("tracker", frame.t, "health", {
      fps: (r.frames - 1) / (span / 1000), handRatio: r.hands / r.frames, maxGapMs: r.maxGapMs,
      delegate: this.tracker.delegate, handedness: frame.handedness,
    });
    this.report = { since: 0, frames: 0, hands: 0, lastT: 0, maxGapMs: 0, lastError: r.lastError };
  }
}
