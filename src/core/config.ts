// Every tunable of the system in one parameter table:
// key -> {section, default, min, max, step}. The table drives the
// defaults, the debug slider panel, persisted overrides and clamping, so a stale or hand-edited
// override can never break the app. Adding a knob = adding a row.
//
// Distances are fractions of the writing square, angles degrees, times ms unless the key says
// otherwise, counts are misses on the current stroke.
import type { InputSource } from "./types.ts";
import { hashString } from "./rng.ts";

/** Bump when the meaning of an existing key changes (logged with every attempt). */
export const CONFIG_SCHEMA_VERSION = 1;

export type Section = "airPen" | "strictness" | "hooks" | "hints" | "grading" | "tutor";

export const SECTION_TITLES: Record<Section, string> = {
  airPen: "Air pen",
  strictness: "Matcher strictness",
  hooks: "Hooks & bends",
  hints: "Hints",
  grading: "Grading",
  tutor: "Tutor",
};

type NumberParam = { section: Section; default: number; min: number; max: number; step: number; int?: boolean; help: string };
type BoolParam = { section: Section; default: boolean; help: string };
type ChoiceParam = { section: Section; default: string; options: readonly string[]; help: string };
export type ParamSpec = NumberParam | BoolParam | ChoiceParam;

export const PARAMS = {
  // ── Air pen ──
  pinch_on: { section: "airPen", default: 0.25, min: 0.05, max: 0.6, step: 0.01, help: "Pinch ratio (thumb–index / hand size) below which the pen goes down" },
  pinch_off: { section: "airPen", default: 0.4, min: 0.1, max: 0.8, step: 0.01, help: "Pinch ratio above which the pen goes up again (hysteresis)" },
  pinch_pointer: { section: "airPen", default: "midpoint", options: ["midpoint", "tip"], help: "Pointer while pinching: thumb–index midpoint or index fingertip" },
  finger_extended_on: { section: "airPen", default: 0.2, min: -0.2, max: 0.8, step: 0.01, help: "Two-finger: (tip–wrist − PIP–wrist) / hand size above which a finger counts as extended" },
  finger_extended_off: { section: "airPen", default: 0.1, min: -0.3, max: 0.7, step: 0.01, help: "Two-finger: extension below which a finger counts as folded again" },
  debounce_frames: { section: "airPen", default: 2, min: 1, max: 6, step: 1, int: true, help: "Consecutive frames a new pen state must hold before it is accepted" },
  pen_trim_ms: { section: "airPen", default: 60, min: 0, max: 200, step: 10, help: "Dropped from both ends of every air stroke (hand moves while the gesture changes)" },
  lost_hand_ms: { section: "airPen", default: 150, min: 0, max: 600, step: 10, help: "A tracking gap shorter than this is bridged; a longer one ends the stroke" },
  one_euro_min_cutoff: { section: "airPen", default: 1.0, min: 0.05, max: 10, step: 0.05, help: "One Euro filter min cutoff (Hz): lower = smoother when slow" },
  one_euro_beta: { section: "airPen", default: 0.01, min: 0, max: 0.2, step: 0.001, help: "One Euro filter speed coefficient (frame pixels): higher = less lag when fast" },
  one_euro_d_cutoff: { section: "airPen", default: 1.0, min: 0.1, max: 10, step: 0.1, help: "One Euro filter derivative cutoff (Hz)" },
  region_size: { section: "airPen", default: 0.6, min: 0.2, max: 1.0, step: 0.01, help: "Camera region mapped onto the writing square, fraction of the shorter frame side" },
  region_cx: { section: "airPen", default: 0.5, min: 0, max: 1, step: 0.01, help: "Region centre x (mirrored view, fraction of frame width)" },
  region_cy: { section: "airPen", default: 0.5, min: 0, max: 1, step: 0.01, help: "Region centre y (fraction of frame height)" },
  // ── Strictness (touch-tuned defaults) ──
  shape_tolerance_scale: { section: "strictness", default: 0.25, min: 0.1, max: 0.5, step: 0.01, help: "Mean point distance allowed = clamp(scale × length, min, max)" },
  shape_tolerance_min: { section: "strictness", default: 0.09, min: 0.02, max: 0.1, step: 0.005, help: "Shape tolerance floor" },
  shape_tolerance_max: { section: "strictness", default: 0.14, min: 0.05, max: 0.25, step: 0.01, help: "Shape tolerance ceiling" },
  endpoint_tolerance_scale: { section: "strictness", default: 0.35, min: 0.15, max: 0.6, step: 0.01, help: "Start/end distance allowed = clamp(scale × length, min, max)" },
  endpoint_tolerance_min: { section: "strictness", default: 0.1, min: 0.02, max: 0.12, step: 0.005, help: "Endpoint tolerance floor (fingertip-sized)" },
  endpoint_tolerance_max: { section: "strictness", default: 0.18, min: 0.06, max: 0.3, step: 0.01, help: "Endpoint tolerance ceiling" },
  direction_tolerance_deg: { section: "strictness", default: 55, min: 15, max: 90, step: 1, help: "Chord direction of every segment between corners must be within this" },
  end_overshoot_scale: { section: "strictness", default: 0.35, min: 0, max: 1, step: 0.05, help: "Straight tail past the reference end clipped up to max(endpoint tol, scale × length); 0 grades the raw stroke" },
  // ── Hooks & bends ──
  corner_min_turn_deg: { section: "hooks", default: 55, min: 25, max: 80, step: 1, help: "Local turn that makes a reference point a corner candidate" },
  min_segment_len: { section: "hooks", default: 0.05, min: 0, max: 0.12, step: 0.005, help: "A corner is required only when both sides are at least this long" },
  turn_tolerance_deg: { section: "hooks", default: 45, min: 15, max: 90, step: 1, help: "How far the learner's turn at a required corner may differ from the reference" },
  corner_min_depth: { section: "hooks", default: 0.08, min: 0, max: 0.2, step: 0.005, help: "A corner is required only when it sticks out this far from its neighbours' chord" },
  bend_min_depth: { section: "hooks", default: 0.19, min: 0.05, max: 0.4, step: 0.01, help: "A corner-less stroke bowing this far from its chord must be drawn bowed (く, し, つ)" },
  // ── Hints (misses on the current stroke before each tier appears) ──
  outline_after_misses: { section: "hints", default: 1, min: 0, max: 6, step: 1, int: true, help: "Tier 2: faint outline of the whole character" },
  marker_after_misses: { section: "hints", default: 2, min: 0, max: 6, step: 1, int: true, help: "Tier 3: start marker + direction arrow (+ ring on a missed bend)" },
  animate_stroke_after_misses: { section: "hints", default: 3, min: 0, max: 8, step: 1, int: true, help: "Tier 4: animate the next stroke" },
  animate_char_after_misses: { section: "hints", default: 5, min: 0, max: 10, step: 1, int: true, help: "Tier 5: animate the whole character" },
  snap_accepted_stroke: { section: "hints", default: true, help: "An accepted stroke is redrawn as the reference stroke" },
  feedback_seconds: { section: "hints", default: 2.0, min: 0.5, max: 6, step: 0.1, help: "How long a feedback message stays" },
  // ── Grading ──
  struggle_failure_ratio: { section: "grading", default: 0.5, min: 0, max: 5, step: 0.1, help: "Misses per expected stroke above which the attempt rates Again" },
  easy_max_seconds_per_stroke: { section: "grading", default: 3.0, min: 0.5, max: 15, step: 0.1, help: "An attempt faster than this per stroke (no misses, no hints) rates Easy" },
  free_alignment: { section: "grading", default: "hungarian", options: ["hungarian", "dp"], help: "Free-mode stroke alignment" },
  free_unmatched_cost: { section: "grading", default: 4.0, min: 1, max: 12, step: 0.1, help: "Cost of leaving a stroke unmatched in free-mode alignment" },
  free_not_ok_penalty: { section: "grading", default: 1.5, min: 0, max: 6, step: 0.1, help: "Added to a pair's cost when the judge does not accept it" },
  // ── Tutor ──
  selection: { section: "tutor", default: "adaptive", options: ["adaptive", "random"], help: "Item order: adaptive (FSRS + look-alikes + weak spots) or random (control arm for evaluation Q6)" },
  new_per_session: { section: "tutor", default: 4, min: 1, max: 15, step: 1, int: true, help: "New kana introduced per session" },
  new_order: { section: "tutor", default: "random", options: ["random", "rows"], help: "Order of new kana: random (any character of the chosen script) or rows (gojūon rows, unlocked one at a time)" },
  row_unlock_ratio: { section: "tutor", default: 0.8, min: 0, max: 1, step: 0.05, help: "Fraction of a gojūon row passed at least once before the next row unlocks" },
  session_length: { section: "tutor", default: 12, min: 3, max: 50, step: 1, int: true, help: "Items per session" },
  challenge_count: { section: "tutor", default: 10, min: 3, max: 30, step: 1, int: true, help: "Characters in the timed challenge" },
  challenge_seconds: { section: "tutor", default: 120, min: 20, max: 600, step: 10, help: "Time limit of the timed challenge" },
} as const satisfies Record<string, ParamSpec>;

export type ParamKey = keyof typeof PARAMS;
type ValueOf<S> = S extends { options: readonly (infer O)[] } ? O : S extends { default: boolean } ? boolean : number;
export type Config = { -readonly [K in ParamKey]: ValueOf<(typeof PARAMS)[K]> };
export type Overrides = Partial<Record<string, unknown>>;

/** Persisted overrides: global ones, and per input source (air needs looser tolerances than touch). */
export type ConfigOverrides = { base?: Overrides; bySource?: Partial<Record<InputSource, Overrides>> };

/** Built-in per-source defaults. Empty until air values are set from logged data. */
export const SOURCE_DEFAULTS: Record<InputSource, Partial<Config>> = { air: {}, touch: {}, mouse: {} };

export const PARAM_KEYS = Object.keys(PARAMS) as ParamKey[];

export function hasParam(key: string): key is ParamKey {
  return Object.prototype.hasOwnProperty.call(PARAMS, key);
}

export function paramSpec(key: ParamKey): ParamSpec {
  return PARAMS[key];
}

export const isBoolParam = (spec: ParamSpec): spec is BoolParam => typeof spec.default === "boolean";
export const isChoiceParam = (spec: ParamSpec): spec is ChoiceParam => "options" in spec;
export const isNumberParam = (spec: ParamSpec): spec is NumberParam => typeof spec.default === "number";

/** The value coerced to the parameter's type and clamped to its range, or null when the key is
 *  unknown or the value cannot be read as that type. */
export function sanitize(key: string, value: unknown): number | boolean | string | null {
  if (!hasParam(key)) return null;
  const spec: ParamSpec = PARAMS[key];
  if (isBoolParam(spec)) {
    if (typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value !== 0;
    return null;
  }
  if (isChoiceParam(spec)) {
    return typeof value === "string" && spec.options.includes(value) ? value : null;
  }
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number)) return null;
  const clamped = Math.min(Math.max(number, spec.min), spec.max);
  return spec.int ? Math.round(clamped) : clamped;
}

export function defaults(): Config {
  const config = {} as Record<string, unknown>;
  for (const key of PARAM_KEYS) config[key] = PARAMS[key].default;
  return config as Config;
}

/** Defaults with the given overrides applied; unknown keys and garbage values are ignored. */
export function fromOverrides(...layers: (Overrides | undefined)[]): Config {
  const config = defaults() as Record<string, unknown>;
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      const clean = sanitize(key, value);
      if (clean !== null) config[key] = clean;
    }
  }
  return config as Config;
}

/** Base defaults → per-source defaults → user base overrides → user per-source overrides. */
export function resolveConfig(overrides: ConfigOverrides | undefined, source: InputSource): Config {
  return fromOverrides(SOURCE_DEFAULTS[source], overrides?.base, overrides?.bySource?.[source]);
}

/** Identifies a config in logs: schema version + hash of every resolved value. */
export function configVersion(config: Config): string {
  const entries = PARAM_KEYS.map((key) => `${key}=${String(config[key])}`).join(";");
  return `v${CONFIG_SCHEMA_VERSION}-${hashString(entries)}`;
}

export function shapeTolerance(config: Config, strokeLength: number): number {
  return Math.min(Math.max(config.shape_tolerance_scale * strokeLength, config.shape_tolerance_min), config.shape_tolerance_max);
}

export function endpointTolerance(config: Config, strokeLength: number): number {
  return Math.min(Math.max(config.endpoint_tolerance_scale * strokeLength, config.endpoint_tolerance_min), config.endpoint_tolerance_max);
}
