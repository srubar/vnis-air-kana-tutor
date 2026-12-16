// Shared data types of the whole system. Every module talks in these.

/** A 2D point or vector. In the matcher: writing-square units, y down. */
export type Vec2 = { x: number; y: number };

/** Input point: writing-square units (y down, may overshoot [0,1]), t in ms. */
export type Point = { x: number; y: number; t: number };
export type Stroke = Point[];
export type InputSource = "air" | "touch" | "mouse";

/** One MediaPipe hand landmark, normalised to the camera frame (x right, y down, unmirrored). */
export type Landmark = { x: number; y: number; z: number };

export type PenDetectorId = "pinch" | "twoFinger" | "override";

export type Script = "hiragana" | "katakana";

/** One character of the reference data (kana.json), strokes in the unit square. */
export type KanaEntry = {
  char: string;
  codepoint: number;
  script: Script;
  romaji: string;
  group: "basic" | "dakuten" | "kanji";
  /** Cleaned stroke polylines (variable vertex count), stroke order, path start → end = direction. */
  strokes: Vec2[][];
  /** Raw KanjiVG path data (109×109 box) for rendering and animation. */
  rawPaths: string[];
};

export type StrokeError =
  | "order"
  | "reversed"
  | "wrongStart"
  | "missingBend"
  | "direction"
  | "shape"
  | "placement"
  | "missing"
  | "extra"
  | "merged"
  | "split";

export const STROKE_ERRORS: readonly StrokeError[] = [
  "order", "reversed", "wrongStart", "missingBend", "direction", "shape",
  "placement", "missing", "extra", "merged", "split",
];

export type StrokeDiag = {
  meanDistance: number;
  startDistance: number;
  endDistance: number;
  turnErrorDeg: number;
  directionErrorDeg: number;
  bendFraction: number | null;
  overshoot: number;
};

export type StrokeVerdict = {
  refIndex: number | null;
  drawnIndex: number | null;
  errors: StrokeError[];
  cost: number;
  diag?: StrokeDiag;
  /** Extra reference / drawn indices for merged and split pairs. */
  refIndices?: number[];
  drawnIndices?: number[];
};

export type CheckMode = "guided" | "free";

export type AttemptResult = {
  char: string;
  mode: CheckMode;
  source: InputSource;
  penDetector?: string;
  passed: boolean;
  score: number;
  misses: number;
  hintsUsed: number;
  strokes: StrokeVerdict[];
  confusedWith?: string;
  /** Highest hint tier shown during the attempt (1 = none … 5 = whole character animated). */
  maxHintTier?: number;
  /** The learner pressed "show me" and gave the character up. */
  gaveUp?: boolean;
  durationMs?: number;
};
