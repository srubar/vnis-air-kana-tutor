// Collects everything about one attempt while it happens and turns it into an AttemptLogEntry.
// Pure data collection: the caller supplies time, ids and device info.
import type { AttemptResult, CheckMode, InputSource, PenDetectorId, Point } from "../core/types.ts";
import { configVersion, type Config } from "../core/config.ts";
import type { DebugEvent } from "../core/debugLog.ts";
import type { FrameTelemetry } from "../input/air/airPenCore.ts";
import type { FrameMapping } from "../input/air/mapping.ts";
import type { PromptKind } from "../tutor/prompt.ts";
import type { AttemptAction, AttemptLogEntry, DeviceInfo, TrackerInfo } from "./logTypes.ts";

export type AttemptMeta = {
  id: string;
  sessionId: string;
  createdAt: number;
  appVersion: string;
  char: string;
  mode: CheckMode;
  source: InputSource;
  penDetector?: PenDetectorId;
  config: Config;
  device: DeviceInfo;
  selectionReason?: string;
  prompt?: PromptKind;
};

export class AttemptRecorder {
  private readonly frames: FrameTelemetry[] = [];
  private readonly pointerStrokes: Point[][] = [];
  private readonly strokes: Point[][] = [];
  private readonly actions: AttemptAction[] = [];
  private readonly debug: DebugEvent[] = [];
  private mapping?: FrameMapping;
  private tracker?: TrackerInfo;
  private revealedAfterStrokes?: number;

  constructor(readonly meta: AttemptMeta) {}

  get strokeCount(): number {
    return this.strokes.length;
  }

  addFrame(frame: FrameTelemetry): void {
    this.frames.push(frame);
  }

  setAir(mapping: FrameMapping, tracker: TrackerInfo): void {
    this.mapping = { ...mapping };
    this.tracker = { ...tracker };
  }

  /** A finished stroke: the processed one the matcher sees, and for touch/mouse the raw one. */
  addStroke(stroke: Point[], raw?: Point[]): void {
    this.strokes.push(stroke);
    if (raw && this.meta.source !== "air") this.pointerStrokes.push(raw);
  }

  addAction(type: AttemptAction["type"], t: number): void {
    this.actions.push({ type, afterStrokes: this.strokes.length, t });
  }

  /** A recall prompt's glyph became visible (outline hint, "Show me"); only the first time counts. */
  markRevealed(): void {
    this.revealedAfterStrokes ??= this.strokes.length;
  }

  addDebug(event: DebugEvent): void {
    this.debug.push(event);
  }

  get debugEvents(): readonly DebugEvent[] {
    return this.debug;
  }

  finish(result: AttemptResult, rating?: number, tracker?: TrackerInfo): AttemptLogEntry {
    const m = this.meta;
    return {
      id: m.id,
      sessionId: m.sessionId,
      createdAt: m.createdAt,
      appVersion: m.appVersion,
      char: m.char,
      mode: m.mode,
      source: m.source,
      penDetector: m.penDetector,
      config: { version: configVersion(m.config), values: { ...m.config } },
      device: m.device,
      tracker: tracker ?? this.tracker,
      mapping: this.mapping,
      frames: m.source === "air" ? this.frames : undefined,
      pointerStrokes: m.source !== "air" ? this.pointerStrokes : undefined,
      strokes: this.strokes,
      actions: this.actions,
      result,
      rating,
      selectionReason: m.selectionReason,
      prompt: m.prompt,
      revealedAfterStrokes: this.revealedAfterStrokes,
      debug: this.debug.length > 0 ? this.debug : undefined,
    };
  }
}

export function deviceInfo(): DeviceInfo {
  const nav = navigator as Navigator & { standalone?: boolean; userAgentData?: { platform?: string } };
  return {
    userAgent: navigator.userAgent,
    platform: nav.userAgentData?.platform ?? navigator.platform ?? "",
    screen: { width: screen.width, height: screen.height, dpr: devicePixelRatio },
    touch: navigator.maxTouchPoints > 0,
    standalone: nav.standalone === true || matchMedia("(display-mode: standalone)").matches,
  };
}

export const newId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
