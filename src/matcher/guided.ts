// Guided mode: each finished stroke is checked against the expected next stroke right away;
// a wrong stroke is rejected with a reason and the learner tries again (Hanzi Writer's quiz mode).
// Pure state machine: no DOM, time comes from the stroke points.
import type { AttemptResult, InputSource, Point, StrokeVerdict, Vec2 } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { debugEnabled, dlog } from "../core/debugLog.ts";
import { polylineLength } from "../core/geometry.ts";
import { analyzeCharacter } from "./reference.ts";
import { diagOf, errorsOf, evaluate, judgeTrace, type JudgeResult, type ReferenceAnalysis } from "./judge.ts";
import { pairCost } from "./costs.ts";
import { HINT_ANIMATE_CHARACTER, tierFor, type HintTier } from "../tutor/hints.ts";

export type GuidedStep = {
  /** Index of the reference stroke this drawing was judged against. */
  refIndex: number;
  accepted: boolean;
  judge: JudgeResult;
  verdict: StrokeVerdict;
  /** Hint tier for the stroke now expected (after this step). */
  hintTier: HintTier;
  done: boolean;
};

export class GuidedAttempt {
  readonly refs: ReferenceAnalysis[];
  strokeIndex = 0;
  missesOnStroke = 0;
  totalMisses = 0;
  maxTier: HintTier = 1;
  /** Strokes on which any hint (tier ≥ 2) was shown. */
  hintedStrokes = new Set<number>();
  manualTier: HintTier = 1;
  gaveUp = false;
  readonly verdicts: StrokeVerdict[] = [];
  readonly drawn: Point[][] = [];
  private firstT: number | null = null;
  private lastT: number | null = null;
  /** Debug trace: the hint tier last reported, per expected stroke. */
  private tracedTier = { stroke: 0, tier: 1 };

  constructor(
    readonly char: string,
    readonly referenceStrokes: Vec2[][],
    readonly config: Config,
    readonly source: InputSource,
    readonly penDetector?: string,
  ) {
    this.refs = analyzeCharacter(char, referenceStrokes, config);
    this.noteTier();
  }

  get strokeCount(): number {
    return this.refs.length;
  }

  get done(): boolean {
    return this.strokeIndex >= this.refs.length;
  }

  /** Current hint tier for the expected stroke. */
  get hintTier(): HintTier {
    if (this.gaveUp) return HINT_ANIMATE_CHARACTER;
    return Math.max(tierFor(this.missesOnStroke, this.config), this.manualTier) as HintTier;
  }

  submit(stroke: Point[]): GuidedStep {
    if (this.done) throw new Error("attempt already finished");
    if (stroke.length > 0) {
      this.firstT ??= stroke[0].t;
      this.lastT = stroke[stroke.length - 1].t;
    }
    const refIndex = this.strokeIndex;
    const judge = evaluate(this.refs[refIndex], stroke, this.config);
    const accepted = judge.verdict === "ok";
    const verdict: StrokeVerdict = {
      refIndex,
      drawnIndex: this.drawn.length,
      errors: errorsOf(judge.verdict),
      cost: pairCost(judge, this.config),
      diag: diagOf(judge),
    };
    if (debugEnabled("judge")) {
      dlog("judge", this.lastT, `${this.char} stroke ${refIndex + 1}/${this.refs.length} ${accepted ? "ok" : judge.verdict}`, {
        attemptStroke: this.drawn.length + 1, missesBefore: this.missesOnStroke, cost: verdict.cost,
        ...judgeTrace(this.refs[refIndex], judge, this.config, polylineLength(stroke)),
      });
    }
    this.drawn.push(stroke);
    this.verdicts.push(verdict);
    if (accepted) {
      this.strokeIndex++;
      this.missesOnStroke = 0;
      this.manualTier = 1;
    } else {
      this.missesOnStroke++;
      this.totalMisses++;
    }
    this.noteTier();
    return { refIndex, accepted, judge, verdict, hintTier: this.hintTier, done: this.done };
  }

  /** The hint button: one tier more for the current stroke. */
  requestHint(): HintTier {
    dlog("tutor", this.lastT, "hint requested", { stroke: this.strokeIndex + 1, tierBefore: this.hintTier });
    this.manualTier = Math.min(Math.max(this.hintTier, this.manualTier) + 1, HINT_ANIMATE_CHARACTER) as HintTier;
    this.noteTier();
    return this.hintTier;
  }

  /** "Show me": the whole character is animated; the attempt counts as not passed. */
  giveUp(): void {
    dlog("tutor", this.lastT, "gave up (show me)", { stroke: this.strokeIndex + 1, misses: this.totalMisses });
    this.gaveUp = true;
    this.noteTier();
  }

  private noteTier(): void {
    if (this.done) return;
    const tier = this.hintTier;
    if (this.tracedTier.stroke !== this.strokeIndex) this.tracedTier = { stroke: this.strokeIndex, tier: 1 };
    if (tier > this.tracedTier.tier) {
      dlog("tutor", this.lastT, `hint tier ${this.tracedTier.tier}→${tier}`, {
        stroke: this.strokeIndex + 1, missesOnStroke: this.missesOnStroke, cause: this.gaveUp ? "giveUp" : this.manualTier >= tier ? "manual" : "misses",
      });
    }
    this.tracedTier.tier = tier;
    if (tier > this.maxTier) this.maxTier = tier;
    if (tier > 1) this.hintedStrokes.add(this.strokeIndex);
  }

  result(): AttemptResult {
    const strokes = this.strokeCount;
    const passed = !this.gaveUp && this.done;
    const score = passed ? Math.max(0, Math.min(1, 1 - this.totalMisses / (2 * strokes) - 0.1 * (this.maxTier - 1))) : 0;
    return {
      char: this.char,
      mode: "guided",
      source: this.source,
      penDetector: this.penDetector,
      passed,
      score,
      misses: this.totalMisses,
      hintsUsed: this.hintedStrokes.size,
      strokes: this.verdicts,
      maxHintTier: this.maxTier,
      gaveUp: this.gaveUp,
      durationMs: this.firstT !== null && this.lastT !== null ? this.lastT - this.firstT : undefined,
    };
  }
}
