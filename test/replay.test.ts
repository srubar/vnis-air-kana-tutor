// Replay harness determinism: an air
// attempt synthesised from landmarks is processed by the live pipeline, logged, exported, re-imported
// and replayed; the replay must give the same strokes and the same verdicts.
import { describe, expect, it } from "vitest";
import { defaults } from "../src/core/config.ts";
import type { Landmark, Point, Vec2 } from "../src/core/types.ts";
import { createRng } from "../src/core/rng.ts";
import { resample } from "../src/core/geometry.ts";
import { requireCharacter } from "../src/data/kanaStore.ts";
import { AirPenCore } from "../src/input/air/airPenCore.ts";
import { PinchDetector } from "../src/input/air/penDetectors.ts";
import { unitToViewPixels, type FrameMapping } from "../src/input/air/mapping.ts";
import { GuidedAttempt } from "../src/matcher/guided.ts";
import { AttemptRecorder } from "../src/storage/attemptRecorder.ts";
import { buildExport, mergeExports, parseExport } from "../src/storage/exportImport.ts";
import { replayAttempt, sameOutcome } from "../src/replay/replayCore.ts";

const mapping: FrameMapping = { frameWidth: 640, frameHeight: 480, cx: 0.5, cy: 0.5, size: 0.6, mirror: true };
const device = { userAgent: "test", platform: "test", screen: { width: 1, height: 1, dpr: 1 }, touch: false, standalone: false };

/** Hand landmarks (normalised, unmirrored) whose pinch midpoint lies at writing-square point p. */
function handAt(p: Vec2, pinched: boolean, rng: ReturnType<typeof createRng>): Landmark[] {
  const view = unitToViewPixels(p, mapping);
  const s = 110;
  const gap = (pinched ? 0.12 : 0.7) * s;
  const pts: Vec2[] = Array.from({ length: 21 }, () => ({ x: view.x, y: view.y + 1.6 * s }));
  pts[8] = { x: view.x - gap / 2, y: view.y };
  pts[4] = { x: view.x + gap / 2, y: view.y };
  pts[9] = { x: view.x, y: view.y + 0.6 * s };
  pts[0] = { x: view.x, y: view.y + 1.6 * s };
  return pts.map((q) => ({ x: 1 - (q.x + rng.gaussian() * 0.8) / 640, y: (q.y + rng.gaussian() * 0.8) / 480, z: 0 }));
}

/** 30 fps frames drawing every stroke of the character: hover to the start, pinch, trace, release. */
function synthesiseFrames(strokes: Vec2[][], seed: number): { t: number; landmarks: Landmark[] | null }[] {
  const rng = createRng(seed);
  const frames: { t: number; landmarks: Landmark[] | null }[] = [];
  let t = 1000;
  let at: Vec2 = { x: 0.5, y: 0.5 };
  const push = (p: Vec2, pinched: boolean): void => {
    frames.push({ t, landmarks: handAt(p, pinched, rng) });
    t += 33;
    at = p;
  };
  for (const stroke of strokes) {
    for (const p of resample([at, stroke[0]], 8)) push(p, false);
    for (let k = 0; k < 4; k++) push(stroke[0], true);
    for (const p of resample(stroke, 28)) push(p, true);
    for (let k = 0; k < 4; k++) push(stroke[stroke.length - 1], true);
    for (let k = 0; k < 4; k++) push(stroke[stroke.length - 1], false);
  }
  frames.push({ t, landmarks: null });
  return frames;
}

describe("replay harness", () => {
  it("reproduces a logged air attempt exactly after export/import", () => {
    const char = requireCharacter("あ");
    const config = defaults();
    const core = new AirPenCore(new PinchDetector(() => config), () => config, () => mapping);
    const attempt = new GuidedAttempt(char.char, char.samples, config, "air", "pinch");
    const recorder = new AttemptRecorder({
      id: "a1", sessionId: "s1", createdAt: 0, appVersion: "test", char: char.char, mode: "guided", source: "air",
      penDetector: "pinch", config, device,
    });
    recorder.setAir(mapping, { delegate: "CPU", fps: 30, frameWidth: 640, frameHeight: 480 });
    const live: Point[][] = [];
    for (const frame of synthesiseFrames(char.samples, 3)) {
      const out = core.step(frame);
      recorder.addFrame(out.telemetry);
      for (const e of out.events) {
        if (e.type !== "end" || attempt.done) continue;
        live.push(e.stroke);
        recorder.addStroke(e.stroke);
        attempt.submit(e.stroke);
      }
    }
    const result = attempt.result();
    expect(live).toHaveLength(3);
    expect(result.passed, JSON.stringify(result.strokes.map((s) => s.errors))).toBe(true);

    const exported = JSON.stringify(buildExport([recorder.finish(result)], [], undefined, 0));
    const merged = mergeExports({ attempts: [], ratings: [] }, parseExport(exported));
    expect(merged.added).toBe(1);
    const replayed = replayAttempt(merged.attempts[0], char, config);
    expect(replayed.strokes).toEqual(live);
    expect(sameOutcome(replayed.result, result)).toBe(true);

    // A stricter config changes the replayed outcome without touching the log.
    const strict = replayAttempt(merged.attempts[0], char, { ...config, shape_tolerance_max: 0.05, shape_tolerance_min: 0.02, shape_tolerance_scale: 0.1 });
    expect(strict.result.misses).toBeGreaterThanOrEqual(result.misses);
  });

  it("rejects files that are not exports", () => {
    expect(() => parseExport("{}")).toThrow(/Not an Air Kana Tutor/);
    expect(() => parseExport("nope")).toThrow(/Not a JSON/);
  });
});
