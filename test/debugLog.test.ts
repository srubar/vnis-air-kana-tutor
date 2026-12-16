// Debug trace (README "Debug trace"): the logger itself, and that the air pen, the guided judge and
// free grading explain their decisions — and do so identically when an attempt is replayed.
import { describe, expect, it } from "vitest";
import { defaults, type Config } from "../src/core/config.ts";
import { addDebugSink, captureDebug, debugCategories, dlog, formatDebugEvent, setDebugCategories, type DebugEvent } from "../src/core/debugLog.ts";
import type { Landmark, Point, Vec2 } from "../src/core/types.ts";
import { requireCharacter } from "../src/data/kanaStore.ts";
import { AirPenCore, type AirFrame } from "../src/input/air/airPenCore.ts";
import { PinchDetector } from "../src/input/air/penDetectors.ts";
import type { FrameMapping } from "../src/input/air/mapping.ts";
import { GuidedAttempt } from "../src/matcher/guided.ts";
import { gradeFree } from "../src/matcher/free.ts";
import * as v from "../src/matcher/variants.ts";
import { AttemptRecorder } from "../src/storage/attemptRecorder.ts";
import { replayAttempt } from "../src/replay/replayCore.ts";

const W = 640;
const H = 480;
const mapping: FrameMapping = { frameWidth: W, frameHeight: H, cx: 0.5, cy: 0.5, size: 0.6, mirror: true };
const device = { userAgent: "test", platform: "test", screen: { width: 1, height: 1, dpr: 1 }, touch: false, standalone: false };

/** A synthetic hand whose thumb tip sits `pinch` hand sizes right of the index tip. */
function hand(x: number, y: number, pinch: number): Landmark[] {
  const s = 120;
  const at = (dx: number, dy: number): Landmark => ({ x: (x + dx * s) / W, y: (y + dy * s) / H, z: 0 });
  const lm: Landmark[] = Array.from({ length: 21 }, () => at(0, 1));
  lm[9] = at(0, 0);
  lm[8] = at(-0.2, -0.95);
  lm[4] = { x: lm[8].x + (pinch * s) / W, y: lm[8].y, z: 0 };
  return lm;
}

const pinchFrames = (ratios: (number | null)[]): AirFrame[] =>
  ratios.map((pinch, i) => ({ t: i * 33, landmarks: pinch === null ? null : hand(250 + i * 4, 260, pinch) }));

const pinchCore = (config: Config = defaults()): AirPenCore => new AirPenCore(new PinchDetector(() => config), () => config, () => mapping);

const messages = (events: DebugEvent[]): string[] => events.map((e) => e.msg);
const timed = (stroke: Vec2[], t0: number): Point[] => stroke.map((p, i) => ({ ...p, t: t0 + i * 20 }));

describe("debug logger", () => {
  it("is silent when off and filters by category", () => {
    const seen: DebugEvent[] = [];
    const remove = addDebugSink((e) => seen.push(e));
    setDebugCategories(null);
    dlog("pen", 1, "off");
    setDebugCategories(["judge", "nonsense"]);
    expect(debugCategories()).toEqual(["judge"]);
    dlog("pen", 2, "filtered");
    dlog("judge", 3, "kept", { x: 1 / 3, inf: Infinity, s: "a" });
    setDebugCategories(null);
    remove();
    expect(seen).toEqual([{ t: 3, cat: "judge", msg: "kept", data: { x: 0.3333, inf: "Infinity", s: "a" } }]);
    expect(formatDebugEvent(seen[0])).toBe("      3.0 [judge] kept  x=0.3333 inf=Infinity s=a");
  });

  it("captureDebug collects and restores the previous state", () => {
    setDebugCategories(["tutor"]);
    const { result, events } = captureDebug(["pen"], () => {
      dlog("pen", 0, "in");
      dlog("tutor", 0, "not captured");
      return 42;
    });
    expect(result).toBe(42);
    expect(messages(events)).toEqual(["in"]);
    expect(debugCategories()).toEqual(["tutor"]);
    setDebugCategories(null);
  });
});

describe("air pen trace", () => {
  it("logs raw flips, accepted pen changes and stroke stats", () => {
    const core = pinchCore();
    const { events } = captureDebug(["pen"], () => pinchFrames([0.8, 0.8, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.8, 0.8, 0.8]).forEach((f) => core.step(f)));
    expect(messages(events)).toEqual(["raw down", "pen DOWN", "raw up", "pen UP", "stroke end (penUp)"]);
    expect(events[0].data).toMatchObject({ detector: "pinch", on: 0.25, off: 0.4 });
    expect(events[1].data?.latencyFrames).toBe(2);
    const stats = events[4].data!;
    expect(stats.points).toBe(8);
    expect(stats.trimMs).toBe(60);
    expect(Number(stats.trimmedPoints)).toBeGreaterThan(0);
    expect(Number(stats.rawPointerLength)).toBeGreaterThan(0);
  });

  it("logs a flicker the debounce swallowed", () => {
    const core = pinchCore();
    const { events } = captureDebug(["pen"], () => pinchFrames([0.8, 0.8, 0.1, 0.8, 0.8]).forEach((f) => core.step(f)));
    expect(messages(events)).toEqual(["raw down", "raw up", "flicker swallowed by debounce (raw down)"]);
    expect(events[2].data?.frames).toBe(1);
  });

  it("logs a lost hand that ends the stroke", () => {
    const core = pinchCore();
    const { events } = captureDebug(["pen"], () =>
      pinchFrames([0.8, 0.1, 0.1, 0.1, 0.1, null, null, null, null, null, null, 0.8]).forEach((f) => core.step(f)));
    expect(messages(events)).toEqual(["raw down", "pen DOWN", "hand lost", "hand lost too long: pen up", "stroke end (handLost)", "hand regained"]);
  });
});

describe("matcher trace", () => {
  const sa = requireCharacter("さ");

  it("guided: the deciding check and its negative margin", () => {
    const g = new GuidedAttempt("さ", sa.samples, defaults(), "touch");
    const { events } = captureDebug(["judge", "tutor"], () => {
      g.submit(timed(v.reversed(sa.samples[0]), 0));
      g.submit(timed(sa.samples[0], 1000));
    });
    const judged = events.filter((e) => e.cat === "judge");
    expect(messages(judged)).toEqual(["さ stroke 1/3 reversed", "さ stroke 1/3 ok"]);
    expect(judged[0].data).toMatchObject({ verdict: "reversed", stage: "start", class: "normal" });
    expect(Number(judged[0].data!.startMargin)).toBeLessThan(0);
    expect(judged[1].data!.stage).toBe("shape");
    expect(Number(judged[1].data!.shapeMargin)).toBeGreaterThanOrEqual(0);
    expect(messages(events.filter((e) => e.cat === "tutor"))).toEqual(["hint tier 1→2"]);
  });

  it("free: in-place and refit passes with per-pair details", () => {
    const shi = requireCharacter("し");
    const small = shi.samples.map((s) => s.map((p) => ({ x: 0.2 + p.x * 0.4, y: 0.2 + p.y * 0.4 })));
    const { events } = captureDebug(["free"], () => gradeFree(shi, small, defaults(), { source: "touch" }));
    const msgs = messages(events);
    expect(msgs[0]).toBe("in place し: fail");
    expect(msgs).toContain("refit");
    expect(msgs).toContain("refit し: pass");
    expect(msgs.some((m) => m.trim().startsWith("in place r1←d1"))).toBe(true);
  });
});

describe("trace determinism", () => {
  it("replaying a logged air attempt twice gives the same trace as live", () => {
    const char = requireCharacter("し");
    const config = defaults();
    const recorder = new AttemptRecorder({
      id: "a1", sessionId: "s1", createdAt: 0, appVersion: "test", char: char.char, mode: "guided", source: "air", penDetector: "pinch", config, device,
    });
    recorder.setAir(mapping, { delegate: "CPU", fps: 30, frameWidth: W, frameHeight: H });
    const core = pinchCore(config);
    const attempt = new GuidedAttempt(char.char, char.samples, config, "air", "pinch");
    const live = captureDebug("all", () => {
      for (const f of pinchFrames([0.8, 0.8, ...Array<number>(20).fill(0.1), 0.8, 0.8, 0.8, null])) {
        const out = core.step(f);
        recorder.addFrame(out.telemetry);
        for (const e of out.events) if (e.type === "end" && !attempt.done) { recorder.addStroke(e.stroke); attempt.submit(e.stroke); }
      }
    }).events;
    const entry = recorder.finish(attempt.result());
    const once = captureDebug("all", () => replayAttempt(entry, char, config)).events;
    const twice = captureDebug("all", () => replayAttempt(entry, char, config)).events;
    expect(once).toEqual(twice);
    // Replay runs the pen over every frame first and grades afterwards, so only the order across
    // categories differs from live.
    for (const cat of ["pen", "judge", "tutor"]) expect(once.filter((e) => e.cat === cat)).toEqual(live.filter((e) => e.cat === cat));
    expect(once).toHaveLength(live.length);
    expect(once.filter((e) => e.cat === "judge")).toHaveLength(1);
  });
});
