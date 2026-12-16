// The practice screen and session controller: show the target (character,
// romaji, optional audio) → the learner draws → feedback → next; a short summary at the end.
// Guided mode checks every stroke at once; free mode grades the whole character; the timed challenge
// is guided mode against the clock.
import type { AttemptResult, InputSource, Point, Vec2 } from "../core/types.ts";
import { configVersion, type Config } from "../core/config.ts";
import { addDebugSink, dlog } from "../core/debugLog.ts";
import { createRng } from "../core/rng.ts";
import { allCharacters, getCharacter, requireCharacter, type KanaCharacter } from "../data/kanaStore.ts";
import { lookalikesOf } from "../data/lookalikes.ts";
import { calibrate, unitToViewPixels } from "../input/air/mapping.ts";
import { AirPen } from "../input/air/airPen.ts";
import type { FrameTelemetry } from "../input/air/airPenCore.ts";
import { PointerInput } from "../input/pointerInput.ts";
import { StrokeStream, type StrokeEvent } from "../input/strokeStream.ts";
import { GuidedAttempt } from "../matcher/guided.ts";
import { gradeFree, type FreeResult, type ReferenceCharacter } from "../matcher/free.ts";
import { analyzeCharacter } from "../matcher/reference.ts";
import { attemptFeedback, guidedStrokeFeedback, type Feedback } from "../tutor/feedback.ts";
import { applyAttempt, isLearned } from "../tutor/learnerModel.ts";
import { newCandidates } from "../tutor/curriculum.ts";
import { selectNext, type SelectionReason } from "../tutor/selectNext.ts";
import { promptFor, type PromptKind } from "../tutor/prompt.ts";
import { HINT_OUTLINE } from "../tutor/hints.ts";
import { RATING_NAMES, type Grade } from "../tutor/scheduler.ts";
import { AttemptRecorder, deviceInfo, newId } from "../storage/attemptRecorder.ts";
import { writeAll } from "../storage/logSink.ts";
import type { TrackerInfo } from "../storage/logTypes.ts";
import type { AppContext, PracticeMode } from "./context.ts";
import { h } from "./dom.ts";
import { pathElement } from "./glyph.ts";
import { HintLayer } from "./hintLayer.ts";
import { Stage } from "./stage.ts";
import { canSpeak, speak } from "./speech.ts";

export type SessionResult = { char: string; result: AttemptResult; rating: Grade };
export type SessionSummary = { mode: PracticeMode; results: SessionResult[]; startedAt: number; endedAt: number; timedOut: boolean };

type Item = {
  character: KanaCharacter;
  reason: SelectionReason | "challenge";
  mode: "guided" | "free";
  config: Config;
  source: InputSource;
  guided: GuidedAttempt | null;
  freeStrokes: Point[][];
  freeHintTier: number;
  recorder: AttemptRecorder;
  finished: boolean;
  lastBend: number | null;
  loops: Set<number>;
  autoCheck: number | null;
  /** copy: the character is shown; recall: prompted by romaji only until revealed. */
  prompt: PromptKind;
  revealed: boolean;
};

type Session = {
  mode: PracticeMode;
  /** The enabled scripts when the session started ("hiragana,katakana"); a change restarts it. */
  scripts: string;
  results: SessionResult[];
  recent: string[];
  introduced: number;
  startedAt: number;
  challenge: { queue: string[]; deadline: number } | null;
};

const ERROR_COLOR = "#ff6b6b";

export class PracticeView {
  readonly root: HTMLElement;
  readonly stage: Stage;
  readonly airPen: AirPen;
  private readonly hints: HintLayer;
  private readonly stream = new StrokeStream();
  private readonly pointer: PointerInput;
  private readonly el: Record<string, HTMLElement>;
  private item: Item | null = null;
  private session: Session | null = null;
  private calibration: { step: 0 | 1; topLeft?: Vec2 } | null = null;
  private advanceTimer: number | null = null;
  private timerInterval: number | null = null;
  private readonly rng = createRng(Date.now() & 0xffffffff);
  private active = false;
  /** The recorder of the attempt in progress: debug trace events go into its log entry. */
  private recording: AttemptRecorder | null = null;
  /** Newest air-pen telemetry frame (debug overlay). */
  lastTelemetry: FrameTelemetry | null = null;
  onSessionEnd: (summary: SessionSummary) => void = () => {};

  constructor(private readonly ctx: AppContext) {
    this.stage = new Stage(() => (this.ctx.prefs.input === "air" && this.airPen.video.videoWidth ? this.airPen.mapping() : null));
    this.hints = new HintLayer(this.stage);
    this.airPen = new AirPen(this.stage.video, () => this.ctx.config("air"), this.stream, {
      onTelemetry: (t) => {
        this.lastTelemetry = t;
        if (this.item && !this.item.finished && this.item.source === "air") this.item.recorder.addFrame(t);
      },
      onFrame: (out, frame) => {
        this.stage.setCursor(out.cursor, out.cursor?.down ?? false);
        this.stage.setLandmarks(frame.landmarks);
      },
    }, ctx.prefs.detector);
    this.pointer = new PointerInput(this.stage.root, () => this.stage.squareRect(), this.stream);
    this.stream.on((e) => this.onStroke(e));
    addDebugSink((e) => this.recording?.addDebug(e));

    const button = (label: string, onclick: () => void, cls = ""): HTMLButtonElement => h("button", { class: cls, onclick: onclick as EventListener }, label);
    this.el = {
      char: h("div", { class: "target-char", lang: "ja" }),
      romaji: h("div", { class: "target-romaji" }),
      reason: h("div", { class: "target-reason" }),
      progress: h("div", { class: "target-progress" }),
      speak: button("🔊", () => this.item && speak(this.item.character.char), "icon-button"),
      feedback: h("div", { class: "feedback", "aria-live": "polite" }),
      hint: button("Hint", () => this.requestHint()),
      showMe: button("Show me", () => void this.giveUp()),
      clear: button("Clear", () => this.clearFree()),
      check: button("Check", () => this.checkFree(), "primary"),
      next: button("Next", () => this.advance(), "primary"),
      skip: button("Skip", () => this.skip(), "subtle"),
      calibrate: button("Calibrate", () => this.startCalibration(), "subtle"),
      status: h("div", { class: "air-status" }),
    };
    const target = h("div", { class: "target" },
      h("div", { class: "target-main" }, this.el.char, h("div", {}, this.el.romaji, this.el.reason)),
      h("div", { class: "target-side" }, this.el.speak, this.el.progress));
    const controls = h("div", { class: "controls" }, this.el.hint, this.el.showMe, this.el.clear, this.el.check, this.el.next, this.el.skip, this.el.calibrate);
    this.root = h("section", { class: "practice" }, target, h("div", { class: "stage-wrap" }, this.stage.root, this.el.status), this.el.feedback, controls);

    // Override detector: spacebar, or touching the screen in air mode.
    addEventListener("keydown", (e) => this.onKey(e, true));
    addEventListener("keyup", (e) => this.onKey(e, false));
    this.stage.root.addEventListener("pointerdown", () => this.ctx.prefs.input === "air" && this.airPen.setOverridePressed(true));
    addEventListener("pointerup", () => this.airPen.setOverridePressed(false));
    addEventListener("pointercancel", () => this.airPen.setOverridePressed(false));
  }

  // ── lifecycle ──────────────────────────────────────────────────────────────

  async activate(): Promise<void> {
    this.active = true;
    await this.applyInputMode();
    if (this.sessionOutdated()) this.startSession();
    else if (!this.item) this.nextItem();
  }

  deactivate(): void {
    this.active = false;
    if (this.airPen.running) this.airPen.stop();
  }

  /** Called when prefs change (input, detector, mode, scripts). */
  async prefsChanged(): Promise<void> {
    if (!this.active) return;
    await this.applyInputMode();
    if (this.airPen.detectorId !== this.ctx.prefs.detector) this.airPen.setDetector(this.ctx.prefs.detector);
    if (this.sessionOutdated()) this.startSession();
  }

  private async applyInputMode(): Promise<void> {
    const air = this.ctx.prefs.input === "air";
    this.pointer.enabled = !air;
    this.stage.setAirMode(air);
    this.stage.showLandmarks = this.ctx.debug;
    this.el.calibrate.hidden = !air;
    if (air && !this.airPen.running) {
      this.el.status.textContent = "Starting camera and hand tracking…";
      try {
        await this.airPen.start();
        this.el.status.textContent = "";
        this.stage.layout();
      } catch (error) {
        this.el.status.textContent = `Camera unavailable: ${(error as Error).message ?? error}. Switch to touch/mouse in the menu.`;
        this.ctx.logError(`camera: ${String(error)}`);
      }
    } else if (!air && this.airPen.running) {
      this.airPen.stop();
      this.stage.setCursor(null);
    }
    if (this.item && !this.item.finished && this.item.freeStrokes.length === 0 && (this.item.guided?.drawn.length ?? 0) === 0) {
      this.resetItem(this.item.character, this.item.reason);
    }
  }

  // ── session ────────────────────────────────────────────────────────────────

  /** No session yet, or one started with a different mode or scripts. */
  private sessionOutdated(): boolean {
    return !this.session || this.session.mode !== this.ctx.prefs.mode || this.session.scripts !== this.ctx.prefs.scripts.join();
  }

  startSession(): void {
    const mode = this.ctx.prefs.mode;
    const now = Date.now();
    let challenge: Session["challenge"] = null;
    if (mode === "challenge") {
      const config = this.ctx.config(this.ctx.defaultSource());
      const allowed = (c: string): boolean => (getCharacter(c)?.group === "basic") && this.ctx.prefs.scripts.includes(requireCharacter(c).script);
      const learned = Object.values(this.ctx.model.chars).filter((s) => isLearned(s) && allowed(s.char)).map((s) => s.char);
      const pool = [...learned, ...newCandidates(this.ctx.model, config, this.ctx.prefs.scripts)];
      const fallback = allCharacters("basic").filter((c) => this.ctx.prefs.scripts.includes(c.script)).map((c) => c.char);
      const source = pool.length >= 3 ? pool : fallback;
      const queue: string[] = [];
      for (let i = 0; i < config.challenge_count; i++) queue.push(this.rng.pick(source));
      challenge = { queue, deadline: now + config.challenge_seconds * 1000 };
    }
    this.session = { mode, scripts: this.ctx.prefs.scripts.join(), results: [], recent: [], introduced: 0, startedAt: now, challenge };
    if (this.timerInterval !== null) clearInterval(this.timerInterval);
    this.timerInterval = challenge ? window.setInterval(() => this.tickChallenge(), 250) : null;
    this.nextItem();
  }

  private tickChallenge(): void {
    const c = this.session?.challenge;
    if (!c) return;
    const left = Math.max(0, c.deadline - Date.now());
    this.updateProgress();
    if (left === 0) this.endSession(true);
  }

  private endSession(timedOut = false): void {
    if (!this.session) return;
    if (this.timerInterval !== null) clearInterval(this.timerInterval);
    this.timerInterval = null;
    const summary: SessionSummary = { mode: this.session.mode, results: this.session.results, startedAt: this.session.startedAt, endedAt: Date.now(), timedOut };
    dlog("tutor", performance.now(), "session end", { mode: summary.mode, items: summary.results.length, passed: summary.results.filter((r) => r.result.passed).length, timedOut });
    this.session = null;
    this.item = null;
    this.recording = null;
    this.hints.reset();
    this.stage.clearInk();
    this.onSessionEnd(summary);
  }

  private nextItem(): void {
    const session = this.session;
    if (!session) return;
    this.clearAdvance();
    let pick: { char: string; reason: SelectionReason | "challenge" } | null;
    if (session.challenge) {
      const char = session.challenge.queue.shift();
      pick = char ? { char, reason: "challenge" } : null;
    } else {
      const config = this.ctx.config(this.ctx.defaultSource());
      if (session.results.length >= config.session_length) pick = null;
      else {
        pick = selectNext(this.ctx.model, {
          now: Date.now(), config, scripts: this.ctx.prefs.scripts, recent: session.recent, introducedThisSession: session.introduced, rng: this.rng,
          allowed: (c) => getCharacter(c)?.group === "basic" && this.ctx.prefs.scripts.includes(requireCharacter(c).script),
        });
      }
    }
    if (!pick) {
      this.endSession();
      return;
    }
    if (pick.reason === "new") session.introduced++;
    this.resetItem(requireCharacter(pick.char), pick.reason);
    if (this.ctx.prefs.autoSpeak) speak(pick.char);
  }

  private resetItem(character: KanaCharacter, reason: Item["reason"]): void {
    // A character never seen before is taught guided even in a free (review) session.
    const mode = this.session?.mode === "free" && reason !== "new" ? "free" : "guided";
    const source = this.ctx.defaultSource();
    const config = this.ctx.config(source);
    const prompt = promptFor(this.ctx.model.chars[character.char], this.ctx.prefs.prompt, this.session?.mode ?? "guided");
    this.item = {
      character, reason, mode, config, source,
      guided: mode === "guided" ? new GuidedAttempt(character.char, character.samples, config, source, this.detectorFor(source)) : null,
      freeStrokes: [],
      freeHintTier: 1,
      recorder: this.newRecorder(character.char, mode, source, config, reason, prompt),
      finished: false,
      lastBend: null,
      loops: new Set(analyzeCharacter(character.char, character.samples, config).flatMap((a, i) => (a.isLoop ? [i] : []))),
      autoCheck: null,
      prompt,
      revealed: prompt === "copy",
    };
    this.recording = this.item.recorder;
    dlog("tutor", performance.now(), `item ${character.char} (${reason})`, {
      mode, source, prompt, detector: this.detectorFor(source) ?? null, strokes: character.samples.length, config: configVersion(config),
    });
    if (source === "air") this.item.recorder.setAir(this.airPen.mapping(), this.trackerInfo());
    this.stage.clearInk();
    this.hints.reset();
    this.setFeedback([]);
    this.renderTarget();
    // A brand-new character starts with its outline (a logged hint, so it rates at most Good) and is
    // animated once, unless it has to be drawn from memory (review / challenge).
    if (reason === "new" && mode === "guided" && prompt === "copy") {
      this.item.recorder.addAction("hint", performance.now());
      this.item.guided!.requestHint();
      this.refreshHints();
      void this.hints.animateCharacter(character);
      this.setFeedback([{ tone: "info", text: `New: ${character.char} (${character.romaji}) — watch, then trace it.` }]);
    } else {
      this.refreshHints();
    }
    this.updateButtons();
  }

  private newRecorder(char: string, mode: "guided" | "free", source: InputSource, config: Config, reason: string, prompt: PromptKind): AttemptRecorder {
    return new AttemptRecorder({
      id: newId(), sessionId: this.ctx.sessionId, createdAt: Date.now(), appVersion: this.ctx.appVersion, char, mode, source,
      penDetector: this.detectorFor(source), config, device: deviceInfo(), selectionReason: reason, prompt,
    });
  }

  private detectorFor(source: InputSource) {
    return source === "air" ? this.airPen.detectorId : undefined;
  }

  trackerInfo(): TrackerInfo {
    const m = this.airPen.mapping();
    return { delegate: this.airPen.tracker.delegate, fps: this.airPen.tracker.fps, frameWidth: m.frameWidth, frameHeight: m.frameHeight };
  }

  // ── strokes ────────────────────────────────────────────────────────────────

  private onStroke(e: StrokeEvent): void {
    if (this.calibration && e.source === "air") {
      if (e.type === "strokeStart") this.calibrationPoint(e.point);
      return;
    }
    const item = this.item;
    if (!item || item.finished) return;
    switch (e.type) {
      case "strokeStart":
        this.clearAutoCheck();
        this.adoptSource(e.source);
        this.stage.beginLive(e.point);
        break;
      case "strokeMove":
        this.stage.addLive(e.point);
        break;
      case "strokeCancel":
        this.stage.endLive();
        break;
      case "strokeEnd":
        this.stage.endLive();
        if (item.mode === "guided") this.guidedStroke(item, e.stroke, e.raw);
        else this.freeStroke(item, e.stroke, e.raw);
        break;
    }
  }

  /** Touch vs mouse is known only from the first stroke; rebuild the attempt with that source's config. */
  private adoptSource(source: InputSource): void {
    const item = this.item!;
    if (item.source === source) return;
    const untouched = item.freeStrokes.length === 0 && (item.guided?.drawn.length ?? 0) === 0;
    if (!untouched) return;
    dlog("tutor", performance.now(), `input source ${item.source}→${source}`, { char: item.character.char });
    const previous = item.recorder;
    item.source = source;
    item.config = this.ctx.config(source);
    item.recorder = this.newRecorder(item.character.char, item.mode, source, item.config, item.reason, item.prompt);
    for (const e of previous.debugEvents) item.recorder.addDebug(e);
    this.recording = item.recorder;
    if (item.guided) item.guided = new GuidedAttempt(item.character.char, item.character.samples, item.config, source, this.detectorFor(source));
  }

  private guidedStroke(item: Item, stroke: Point[], raw: Point[]): void {
    const guided = item.guided!;
    const step = guided.submit(stroke);
    item.recorder.addStroke(stroke, raw);
    if (step.accepted) {
      item.lastBend = null;
      if (item.config.snap_accepted_stroke) this.stage.layers.done.append(pathElement(item.character.rawPaths[step.refIndex], "done-stroke"));
      else this.stage.keepStroke(stroke);
      this.setFeedback([guidedStrokeFeedback(step.verdict, true, false)]);
    } else {
      item.lastBend = step.verdict.diag?.bendFraction ?? null;
      this.stage.flashStroke(stroke, ERROR_COLOR);
      this.setFeedback([guidedStrokeFeedback(step.verdict, false, item.loops.has(step.refIndex))]);
    }
    if (step.done) void this.finish(guided.result());
    else this.refreshHints();
  }

  private freeStroke(item: Item, stroke: Point[], raw: Point[]): void {
    item.freeStrokes.push(stroke);
    item.recorder.addStroke(stroke, raw);
    this.stage.keepStroke(stroke);
    this.updateButtons();
    if (item.freeStrokes.length >= item.character.samples.length) {
      // Air input has no natural "done" gesture: check after a short pause once enough strokes exist.
      item.autoCheck = window.setTimeout(() => this.checkFree(), item.source === "air" ? 1600 : 2400);
    }
  }

  private clearAutoCheck(): void {
    if (this.item?.autoCheck) clearTimeout(this.item.autoCheck);
    if (this.item) this.item.autoCheck = null;
  }

  private refreshHints(): void {
    const item = this.item;
    if (!item) return;
    const tier = item.guided ? item.guided.hintTier : Math.min(item.freeHintTier, 2);
    if (item.guided) this.hints.show(item.character, item.guided.strokeIndex, tier, tier >= 3 ? item.lastBend : null);
    else this.hints.show(item.character, 0, tier);
    // The outline shows the shape anyway: a recall prompt stops hiding the character.
    if (tier >= HINT_OUTLINE) this.reveal();
    this.updateProgress();
  }

  // ── actions ────────────────────────────────────────────────────────────────

  private requestHint(): void {
    const item = this.item;
    if (!item || item.finished) return;
    item.recorder.addAction("hint", performance.now());
    if (item.guided) item.guided.requestHint();
    else {
      dlog("tutor", performance.now(), "hint requested (free: outline)", { strokesDrawn: item.freeStrokes.length });
      item.freeHintTier = 2;
    }
    this.refreshHints();
  }

  private async giveUp(): Promise<void> {
    const item = this.item;
    if (!item || item.finished) return;
    item.recorder.addAction("giveUp", performance.now());
    if (item.guided) {
      item.guided.giveUp();
      await this.finish(item.guided.result());
    } else {
      await this.finish({ ...this.gradeFreeItem(item), passed: false, gaveUp: true, maxHintTier: 5 });
    }
  }

  private clearFree(): void {
    const item = this.item;
    if (!item || item.finished || item.mode !== "free") return;
    this.clearAutoCheck();
    this.resetItem(item.character, item.reason);
  }

  private checkFree(): void {
    const item = this.item;
    if (!item || item.finished || item.mode !== "free" || item.freeStrokes.length === 0) return;
    this.clearAutoCheck();
    if (item.source === "air") this.airPen.flush();
    void this.finish(this.gradeFreeItem(item));
  }

  private gradeFreeItem(item: Item): FreeResult {
    const lookalikes = lookalikesOf(item.character.char).map(getCharacter).filter((c): c is KanaCharacter => c !== undefined) as ReferenceCharacter[];
    const strokes = item.freeStrokes;
    const durationMs = strokes.length > 0 ? strokes[strokes.length - 1][strokes[strokes.length - 1].length - 1].t - strokes[0][0].t : undefined;
    const result = gradeFree(item.character, strokes, item.config, { source: item.source, penDetector: this.detectorFor(item.source), lookalikes, durationMs });
    return { ...result, hintsUsed: item.freeHintTier > 1 ? 1 : 0, maxHintTier: item.freeHintTier };
  }

  private skip(): void {
    if (!this.session) return;
    this.clearAutoCheck();
    if (this.item) {
      dlog("tutor", performance.now(), `skipped ${this.item.character.char}`, { strokesDrawn: this.item.recorder.strokeCount });
      this.session.recent.unshift(this.item.character.char);
    }
    this.nextItem();
  }

  private async finish(result: AttemptResult & { placement?: FreeResult["placement"] }): Promise<void> {
    const item = this.item;
    const session = this.session;
    if (!item || !session || item.finished) return;
    if (result.gaveUp) this.reveal();
    item.finished = true;
    this.clearAutoCheck();
    result.source = item.source;
    const character = item.character;
    const { model, rating } = applyAttempt(this.ctx.model, result, character.samples.length, Date.now(), item.config);
    this.ctx.model = model;
    void this.ctx.saveModel();
    dlog("tutor", performance.now(), `attempt ${character.char} ${result.passed ? "passed" : "failed"} → ${RATING_NAMES[rating]}`, {
      mode: result.mode, source: item.source, score: result.score, misses: result.misses, hintsUsed: result.hintsUsed,
      maxHintTier: result.maxHintTier ?? null, gaveUp: result.gaveUp ?? false, durationMs: result.durationMs ?? null,
      confusedWith: result.confusedWith ?? null, errors: [...new Set(result.strokes.flatMap((s) => s.errors))].join(",") || null,
    });
    const entry = item.recorder.finish(result, rating, item.source === "air" ? this.trackerInfo() : undefined);
    this.recording = null;
    void writeAll(this.ctx.sinks, entry).then((failures) => failures.forEach((f) => this.ctx.logError(`log ${f.sink}: ${String(f.error)}`)));
    session.results.push({ char: character.char, result, rating });
    session.recent.unshift(character.char);

    const messages: Feedback[] = attemptFeedback(result, character.char, item.loops);
    messages.push({ tone: "info", text: `Rated ${RATING_NAMES[rating]}.` });
    this.setFeedback(messages);
    this.reveal();
    // Show the textbook character next to what was drawn (after recall too, unless accepted strokes
    // were already snapped to the reference).
    if (item.mode === "free" || !result.passed || (item.prompt === "recall" && !item.config.snap_accepted_stroke)) {
      this.stage.layers.review.replaceChildren(...character.rawPaths.map((d) => pathElement(d, "review-stroke")));
    }
    if (result.gaveUp) await this.hints.animateCharacter(character);
    this.updateButtons();
    this.updateProgress();
    if (result.passed) this.advanceTimer = window.setTimeout(() => this.advance(), session.challenge ? 500 : 1400);
  }

  private advance(): void {
    this.clearAdvance();
    if (this.session) this.nextItem();
  }

  private clearAdvance(): void {
    if (this.advanceTimer !== null) clearTimeout(this.advanceTimer);
    this.advanceTimer = null;
  }

  // ── calibration ────────────────────────────────────────────────────────────

  private startCalibration(): void {
    if (this.ctx.prefs.input !== "air" || !this.airPen.running) return;
    this.calibration = { step: 0 };
    this.hints.reset();
    this.stage.root.classList.add("calibrating", "cal-tl");
    this.setFeedback([{ tone: "info", text: "Calibration: put the pen down (your pen gesture) at the TOP-LEFT corner of the box." }]);
  }

  private calibrationPoint(p: Point): void {
    const cal = this.calibration!;
    const view = unitToViewPixels(p, this.airPen.mapping());
    if (cal.step === 0) {
      this.calibration = { step: 1, topLeft: view };
      this.stage.root.classList.replace("cal-tl", "cal-br");
      this.setFeedback([{ tone: "info", text: "Now put the pen down at the BOTTOM-RIGHT corner." }]);
      return;
    }
    const region = calibrate(cal.topLeft!, view, this.airPen.mapping());
    dlog("tutor", p.t, "calibrated", { ...region, topLeftX: cal.topLeft!.x, topLeftY: cal.topLeft!.y, bottomRightX: view.x, bottomRightY: view.y });
    this.calibration = null;
    this.stage.root.classList.remove("calibrating", "cal-br", "cal-tl");
    this.ctx.overrides = { ...this.ctx.overrides, base: { ...this.ctx.overrides.base, region_cx: region.cx, region_cy: region.cy, region_size: region.size } };
    void this.ctx.saveOverrides();
    this.stage.layout();
    this.setFeedback([{ tone: "good", text: `Calibrated: region ${Math.round(region.size * 100)} % of the frame.` }]);
    if (this.item) this.resetItem(this.item.character, this.item.reason);
  }

  // ── rendering ──────────────────────────────────────────────────────────────

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (!this.active || (e.target instanceof HTMLElement && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
    if (e.code === "Space") {
      e.preventDefault();
      if (this.ctx.prefs.input === "air") this.airPen.setOverridePressed(down);
    } else if (down && e.key === "Enter") {
      if (this.item?.finished) this.advance();
      else this.checkFree();
    } else if (down && e.key.toLowerCase() === "h") {
      this.requestHint();
    }
  }

  private renderTarget(): void {
    const item = this.item!;
    const hidden = !item.revealed;
    this.el.char.textContent = hidden ? "?" : item.character.char;
    this.el.char.classList.toggle("hidden-glyph", hidden);
    // か and カ share romaji: a recall prompt names the script.
    this.el.romaji.textContent = item.prompt === "recall" ? `${item.character.romaji} · ${item.character.script}` : item.character.romaji;
    const labels: Record<string, string> = { due: "review", lookalike: "look-alike drill", weakness: "practice your weak spot", new: "new", practice: "extra practice", challenge: "challenge", random: "random order" };
    this.el.reason.textContent = `${labels[item.reason] ?? item.reason}${item.prompt === "recall" ? " · from memory" : ""} · ${item.mode === "free" ? "draw the whole character" : `${item.character.samples.length} stroke${item.character.samples.length > 1 ? "s" : ""}`}`;
    this.el.speak.hidden = !canSpeak();
    this.updateProgress();
  }

  /** Makes a recall prompt's character visible (hint outline, "Show me", end of the attempt). */
  private reveal(): void {
    const item = this.item;
    if (!item || item.revealed) return;
    item.revealed = true;
    if (!item.finished) item.recorder.markRevealed();
    dlog("tutor", performance.now(), `revealed ${item.character.char}`, { strokesDrawn: item.recorder.strokeCount, finished: item.finished });
    this.renderTarget();
  }

  private updateProgress(): void {
    const s = this.session;
    if (!s) return;
    if (s.challenge) {
      const left = Math.max(0, Math.ceil((s.challenge.deadline - Date.now()) / 1000));
      this.el.progress.textContent = `${s.results.filter((r) => r.result.passed).length} ✓ · ${s.challenge.queue.length + (this.item && !this.item.finished ? 1 : 0)} left · ${left}s`;
    } else {
      const total = this.ctx.config(this.ctx.defaultSource()).session_length;
      this.el.progress.textContent = `${Math.min(s.results.length + (this.item?.finished ? 0 : 1), total)} / ${total}`;
    }
  }

  private updateButtons(): void {
    const item = this.item;
    const finished = !item || item.finished;
    const free = item?.mode === "free";
    this.el.hint.hidden = finished;
    this.el.showMe.hidden = finished;
    this.el.clear.hidden = finished || !free;
    this.el.check.hidden = finished || !free;
    (this.el.check as HTMLButtonElement).disabled = !item || item.freeStrokes.length === 0;
    this.el.next.hidden = !finished || !item;
    this.el.skip.hidden = finished;
  }

  private setFeedback(messages: Feedback[]): void {
    this.el.feedback.replaceChildren(...messages.map((m) => h("div", { class: `fb fb-${m.tone}` }, m.text)));
  }

  /** For the debug overlay. */
  debugState(): Record<string, string> {
    const core = this.airPen.core;
    return {
      item: this.item ? `${this.item.character.char} (${this.item.mode}, ${this.item.source})` : "-",
      tier: this.item?.guided ? String(this.item.guided.hintTier) : "-",
      drawing: core?.drawing ? "pen down" : "pen up",
    };
  }
}
