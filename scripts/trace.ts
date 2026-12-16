// Debug trace of logged attempts (README "Debug trace"): re-runs every selected attempt from an export
// (air: pen detector, debounce, smoothing, trim over the raw landmarks; then the matcher) with tracing
// on and prints why each decision was made — signal vs threshold, value vs tolerance and the margin.
// With --set the same attempts are traced under a candidate config, to see how close rejected strokes
// were and what a change does. --logged prints the trace recorded on the device instead.
//
//   npm run trace -- <export.json | directory>... [--char あ] [--id <attemptId>] [--cat pen,judge]
//                    [--set key=value,...] [--detector pinch|twoFinger|override] [--failed] [--logged]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fromOverrides, hasParam } from "../src/core/config.ts";
import { captureDebug, DEBUG_CATEGORIES, formatDebugEvent, type DebugEvent } from "../src/core/debugLog.ts";
import type { PenDetectorId } from "../src/core/types.ts";
import { getCharacter } from "../src/data/kanaStore.ts";
import { lookalikesOf } from "../src/data/lookalikes.ts";
import { replayAttempt } from "../src/replay/replayCore.ts";
import { parseExport } from "../src/storage/exportImport.ts";
import type { AttemptLogEntry } from "../src/storage/logTypes.ts";

const args = process.argv.slice(2);
const inputs: string[] = [];
let chars: string[] | null = null;
let ids: string[] | null = null;
let categories: string[] = [...DEBUG_CATEGORIES];
let overrides: Record<string, string> = {};
let detector: PenDetectorId | undefined;
let logged = false;
let failedOnly = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--char") chars = [...args[++i]];
  else if (a === "--id") ids = args[++i].split(",");
  else if (a === "--cat") categories = args[++i].split(",");
  else if (a === "--set") overrides = Object.fromEntries(args[++i].split(",").map((kv) => kv.split("=").map((s) => s.trim())));
  else if (a === "--detector") detector = args[++i] as PenDetectorId;
  else if (a === "--logged") logged = true;
  else if (a === "--failed") failedOnly = true;
  else inputs.push(a);
}
for (const key of Object.keys(overrides)) if (!hasParam(key)) throw new Error(`Unknown config key: ${key}`);
if (inputs.length === 0) {
  console.error("usage: npm run trace -- <export.json | dir>... [--char あ] [--id id] [--cat pen,judge] [--set k=v,...] [--detector pinch] [--failed] [--logged]");
  process.exit(1);
}

const files = inputs.flatMap((p) => (statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith(".json")).map((f) => join(p, f)) : [p]));
let attempts: AttemptLogEntry[] = [];
for (const file of files) attempts.push(...parseExport(readFileSync(file, "utf8")).attempts);
attempts = [...new Map(attempts.map((a) => [a.id, a])).values()].sort((a, b) => a.createdAt - b.createdAt);
attempts = attempts.filter((a) => (!chars || chars.includes(a.char)) && (!ids || ids.some((id) => a.id.startsWith(id))) && (!failedOnly || !a.result.passed));

const outcome = (r: { passed: boolean; misses: number }): string => `${r.passed ? "pass" : "FAIL"} (${r.misses} miss)`;
const print = (entry: AttemptLogEntry, events: readonly DebugEvent[]): void => {
  // Times relative to the attempt's first frame (air) or first stroke point, so traces line up.
  const t0 = entry.frames?.[0]?.t ?? entry.strokes[0]?.[0]?.t ?? events.find((e) => e.t !== null)?.t ?? 0;
  for (const e of events) if (categories.includes(e.cat)) console.log(formatDebugEvent({ ...e, t: e.t === null ? null : e.t - t0 }));
};

let changed = 0;
for (const entry of attempts) {
  const ref = getCharacter(entry.char);
  const head = `── ${entry.char} · ${entry.mode} · ${entry.source}${entry.penDetector ? ` (${entry.penDetector})` : ""} · ${new Date(entry.createdAt).toISOString()} · ${entry.id.slice(0, 8)}`;
  if (logged) {
    console.log(`${head} · logged ${outcome(entry.result)}`);
    if (entry.debug) print(entry, entry.debug);
    else console.log("   (no trace recorded: logging was off on the device)");
    continue;
  }
  if (!ref) continue;
  const config = fromOverrides(entry.config.values, overrides);
  const lookalikes = lookalikesOf(entry.char).map(getCharacter).filter((c) => c !== undefined);
  const { result: replayed, events } = captureDebug(categories, () => replayAttempt(entry, ref, config, { detector, lookalikes }));
  const differs = replayed.result.passed !== entry.result.passed || replayed.result.misses !== entry.result.misses;
  if (differs) changed++;
  console.log(`${head} · logged ${outcome(entry.result)} · replayed ${outcome(replayed.result)}${differs ? "  ← changed" : ""}`);
  print(entry, events);
}
console.log(`\n${attempts.length} attempts${logged ? "" : ` · ${changed} changed outcome`}${Object.keys(overrides).length ? ` · overrides ${JSON.stringify(overrides)}` : ""}`);
