// MediaPipe HandLandmarker wrapper: VIDEO mode, one hand, model and WASM served by the app
// itself. The GPU delegate is tried first with a CPU fallback (iOS Safari); the delegate in use is
// exposed for the debug overlay and the attempt log.
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import type { Landmark } from "../../core/types.ts";

export type TrackerFrame = { t: number; landmarks: Landmark[] | null; handedness: string | null };
export type Delegate = "GPU" | "CPU";

const BASE = import.meta.env.BASE_URL;
const MODEL_URL = `${BASE}models/hand_landmarker.task`;
const WASM_URL = `${BASE}mediapipe/wasm`;

export class HandTracker {
  delegate: Delegate = "CPU";
  fps = 0;
  lastError: string | null = null;
  private landmarker: HandLandmarker | null = null;
  private running = false;
  private lastVideoTime = -1;
  private frameTimes: number[] = [];
  private lastT = 0;

  async init(): Promise<void> {
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    const create = (delegate: Delegate) => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: "VIDEO",
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try {
      this.landmarker = await create("GPU");
      this.delegate = "GPU";
    } catch (error) {
      console.warn("HandLandmarker: GPU delegate failed, falling back to CPU", error);
      this.lastError = `GPU delegate failed: ${String(error)}`;
      this.landmarker = await create("CPU");
      this.delegate = "CPU";
    }
    console.info(`HandLandmarker ready (${this.delegate} delegate)`);
  }

  /** Runs detection on every new video frame until stop(). */
  start(video: HTMLVideoElement, onFrame: (frame: TrackerFrame) => void): void {
    if (!this.landmarker) throw new Error("HandTracker.init() first");
    this.running = true;
    const useVfc = "requestVideoFrameCallback" in HTMLVideoElement.prototype;
    const tick = (): void => {
      if (!this.running) return;
      this.process(video, onFrame);
      if (useVfc) video.requestVideoFrameCallback(tick);
      else requestAnimationFrame(tick);
    };
    if (useVfc) video.requestVideoFrameCallback(tick);
    else requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
  }

  close(): void {
    this.stop();
    this.landmarker?.close();
    this.landmarker = null;
  }

  private process(video: HTMLVideoElement, onFrame: (frame: TrackerFrame) => void): void {
    if (!this.landmarker || video.readyState < 2 || video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = video.currentTime;
    // MediaPipe requires strictly increasing timestamps.
    const t = Math.max(performance.now(), this.lastT + 0.001);
    this.lastT = t;
    try {
      const result = this.landmarker.detectForVideo(video, t);
      const hand = result.landmarks?.[0];
      onFrame({
        t,
        landmarks: hand ? hand.map((l) => ({ x: l.x, y: l.y, z: l.z })) : null,
        handedness: result.handedness?.[0]?.[0]?.categoryName ?? null,
      });
    } catch (error) {
      this.lastError = String(error);
    }
    this.frameTimes.push(t);
    while (this.frameTimes.length > 0 && t - this.frameTimes[0] > 1000) this.frameTimes.shift();
    this.fps = this.frameTimes.length;
  }
}
