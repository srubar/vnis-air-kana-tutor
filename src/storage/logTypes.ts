// What every attempt log entry holds: all 21 raw landmarks per frame before smoothing,
// the pen detector and its signal per frame, the final strokes, the writing-square mapping, tracker
// delegate and fps, device/browser, input source, config version and values, and the AttemptResult.
// Never video frames.
import type { AttemptResult, CheckMode, InputSource, PenDetectorId, Point, StrokeError } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import type { DebugEvent } from "../core/debugLog.ts";
import type { FrameTelemetry } from "../input/air/airPenCore.ts";
import type { FrameMapping } from "../input/air/mapping.ts";
import type { LearnerModel } from "../tutor/learnerModel.ts";
import type { PromptKind } from "../tutor/prompt.ts";

export const LOG_FORMAT = "air-kana-tutor-log";
export const LOG_FORMAT_VERSION = 1;

/** A learner action that changes guided grading, placed by the number of strokes drawn before it. */
export type AttemptAction = { type: "hint" | "giveUp"; afterStrokes: number; t: number };

export type DeviceInfo = {
  userAgent: string;
  platform: string;
  screen: { width: number; height: number; dpr: number };
  touch: boolean;
  standalone: boolean;
};

export type TrackerInfo = { delegate: "GPU" | "CPU"; fps: number; frameWidth: number; frameHeight: number };

export type AttemptLogEntry = {
  id: string;
  sessionId: string;
  createdAt: number;
  appVersion: string;
  char: string;
  mode: CheckMode;
  source: InputSource;
  penDetector?: PenDetectorId;
  config: { version: string; values: Config };
  device: DeviceInfo;
  tracker?: TrackerInfo;
  mapping?: FrameMapping;
  /** Air only: every tracker frame of the attempt, raw. */
  frames?: FrameTelemetry[];
  /** Touch / mouse: the raw pointer strokes. */
  pointerStrokes?: Point[][];
  /** The strokes handed to the matcher (air: smoothed and trimmed). */
  strokes: Point[][];
  actions: AttemptAction[];
  result: AttemptResult;
  rating?: number;
  selectionReason?: string;
  /** copy: the character was shown; recall: prompted by romaji only (absent in older logs). */
  prompt?: PromptKind;
  /** Recall only: strokes drawn before the character was revealed (hint outline or "Show me"); absent if never. */
  revealedAfterStrokes?: number;
  /** Debug trace events emitted during the attempt; only when logging was on (?debug or ?log=…). */
  debug?: DebugEvent[];
};

/** A human rater's verdict on a logged attempt. */
export type RaterVerdict = {
  attemptId: string;
  rater: string;
  ok: boolean;
  errors: StrokeError[];
  note: string;
  createdAt: number;
};

export type LogExport = {
  format: typeof LOG_FORMAT;
  version: number;
  exportedAt: number;
  attempts: AttemptLogEntry[];
  ratings: RaterVerdict[];
  learner?: LearnerModel;
};
