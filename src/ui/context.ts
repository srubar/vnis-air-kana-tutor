// App-wide state: learner model, preferences, config overrides, log sinks; persisted in IndexedDB.
import type { InputSource, PenDetectorId, Script } from "../core/types.ts";
import { resolveConfig, type Config, type ConfigOverrides } from "../core/config.ts";
import { addDebugSink, debugCategories, formatDebugEvent, setDebugCategories, type DebugEvent } from "../core/debugLog.ts";
import { emptyModel, type LearnerModel } from "../tutor/learnerModel.ts";
import type { PromptPref } from "../tutor/prompt.ts";
import { getValue, requestPersistence, setValue } from "../storage/db.ts";
import { IndexedDbSink, type LogSink } from "../storage/logSink.ts";
import { newId } from "../storage/attemptRecorder.ts";

export type InputMode = "air" | "pointer";
export type PracticeMode = "guided" | "free" | "challenge";

export type Prefs = {
  input: InputMode;
  detector: PenDetectorId;
  mode: PracticeMode;
  scripts: Script[];
  autoSpeak: boolean;
  /** recall: learned kana are prompted by romaji only and drawn from memory; copy: always show the character. */
  prompt: PromptPref;
};

const DEFAULT_PREFS: Prefs = { input: "pointer", detector: "pinch", mode: "guided", scripts: ["hiragana"], autoSpeak: false, prompt: "recall" };

/** Debug trace events kept in memory (debug overlay, "Save trace"). */
const DEBUG_RING_SIZE = 2000;

export class AppContext {
  model: LearnerModel = emptyModel();
  prefs: Prefs = { ...DEFAULT_PREFS };
  overrides: ConfigOverrides = {};
  readonly sinks: LogSink[] = [new IndexedDbSink()];
  readonly sessionId = newId();
  readonly debug = new URLSearchParams(location.search).has("debug");
  /** Newest debug trace events, when tracing is on (?debug = every category, ?log=pen,judge = some). */
  readonly debugEvents: DebugEvent[] = [];
  readonly appVersion = __APP_VERSION__;
  persisted: boolean | null = null;
  storageError: string | null = null;
  readonly errors: string[] = [];
  private readonly listeners = new Set<() => void>();

  constructor() {
    const log = new URLSearchParams(location.search).get("log");
    setDebugCategories(log !== null ? (log === "" || log === "all" ? "all" : log.split(",").map((c) => c.trim())) : this.debug ? "all" : null);
    if (debugCategories().length === 0) return;
    addDebugSink((e) => {
      this.debugEvents.push(e);
      if (this.debugEvents.length > DEBUG_RING_SIZE) this.debugEvents.shift();
      console.log(formatDebugEvent(e));
    });
    console.info(`debug trace on: ${debugCategories().join(", ")}`);
  }

  async load(): Promise<void> {
    try {
      this.model = (await getValue<LearnerModel>("learner")) ?? emptyModel();
      this.prefs = { ...DEFAULT_PREFS, ...((await getValue<Partial<Prefs>>("prefs")) ?? {}) };
      this.overrides = (await getValue<ConfigOverrides>("configOverrides")) ?? {};
    } catch (error) {
      this.storageError = String(error);
      this.logError(`storage: ${String(error)}`);
    }
    this.persisted = await requestPersistence();
  }

  /** The resolved config for an input source. */
  config(source: InputSource): Config {
    return resolveConfig(this.overrides, source);
  }

  /** Default source for the current input mode before the first stroke reveals the pointer type. */
  defaultSource(): InputSource {
    if (this.prefs.input === "air") return "air";
    return matchMedia("(pointer: coarse)").matches ? "touch" : "mouse";
  }

  async saveModel(): Promise<void> {
    await this.persist("learner", this.model);
  }

  async savePrefs(): Promise<void> {
    await this.persist("prefs", this.prefs);
    this.changed();
  }

  async saveOverrides(): Promise<void> {
    await this.persist("configOverrides", this.overrides);
    this.changed();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  changed(): void {
    for (const l of this.listeners) l();
  }

  logError(message: string): void {
    this.errors.push(`${new Date().toISOString().slice(11, 19)} ${message}`);
    if (this.errors.length > 30) this.errors.shift();
  }

  private async persist(key: string, value: unknown): Promise<void> {
    try {
      await setValue(key, value);
    } catch (error) {
      this.logError(`save ${key}: ${String(error)}`);
    }
  }
}
