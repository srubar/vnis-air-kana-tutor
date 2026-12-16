// Debug trace for tuning (README "Debug trace"): why the air pen, the judge, free grading and the
// tutor decided what they did — signal vs threshold, measured value vs tolerance and the margin.
// Module-level and pure (no DOM, no clock: callers pass the time they have), so the live app, replay
// and scripts emit the same events. Off by default; a disabled category costs one lookup.
//
// Only transitions and per-stroke / per-attempt summaries are logged. Per-frame values are already in
// the attempt log's `frames`.

export type DebugCategory = "pen" | "tracker" | "judge" | "free" | "tutor";
export const DEBUG_CATEGORIES: readonly DebugCategory[] = ["pen", "tracker", "judge", "free", "tutor"];

export type DebugValue = number | string | boolean | null;
export type DebugData = Record<string, DebugValue>;

export type DebugEvent = {
  /** ms on the frame / stroke clock (performance.now() live), null when the caller has no time. */
  t: number | null;
  cat: DebugCategory;
  msg: string;
  data?: DebugData;
};

export type DebugSink = (event: DebugEvent) => void;

let enabled = new Set<DebugCategory>();
const sinks = new Set<DebugSink>();

/** "all", a list of categories, or null (off). Unknown names are ignored. */
export function setDebugCategories(categories: "all" | readonly string[] | null): void {
  if (categories === "all") enabled = new Set(DEBUG_CATEGORIES);
  else enabled = new Set((categories ?? []).filter((c): c is DebugCategory => (DEBUG_CATEGORIES as readonly string[]).includes(c)));
}

export function debugCategories(): DebugCategory[] {
  return [...enabled];
}

export function debugEnabled(cat: DebugCategory): boolean {
  return enabled.has(cat);
}

export function addDebugSink(sink: DebugSink): () => void {
  sinks.add(sink);
  return () => sinks.delete(sink);
}

const round = (v: DebugValue): DebugValue => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : typeof v === "number" ? String(v) : v);

/** Emits an event to every sink when its category is on. Numbers are rounded to 4 decimals. */
export function dlog(cat: DebugCategory, t: number | null | undefined, msg: string, data?: DebugData): void {
  if (!enabled.has(cat) || sinks.size === 0) return;
  const event: DebugEvent = { t: t ?? null, cat, msg };
  if (data) {
    event.data = {};
    for (const [k, v] of Object.entries(data)) if (v !== undefined) event.data[k] = round(v);
  }
  for (const sink of sinks) sink(event);
}

/** Runs `fn` with the given categories on and collects what it logs; restores the previous state. */
export function captureDebug<T>(categories: "all" | readonly string[], fn: () => T): { result: T; events: DebugEvent[] } {
  const previous = enabled;
  const events: DebugEvent[] = [];
  const remove = addDebugSink((e) => events.push(e));
  setDebugCategories(categories);
  try {
    return { result: fn(), events };
  } finally {
    remove();
    enabled = previous;
  }
}

/** One line of text: `  1234.5 [judge] stroke 2/3 shape  mean=0.142 shapeTol=0.12 …`. */
export function formatDebugEvent(e: DebugEvent): string {
  const t = e.t === null ? "".padStart(9) : e.t.toFixed(1).padStart(9);
  const data = e.data ? "  " + Object.entries(e.data).map(([k, v]) => `${k}=${v}`).join(" ") : "";
  return `${t} [${e.cat}] ${e.msg}${data}`;
}
