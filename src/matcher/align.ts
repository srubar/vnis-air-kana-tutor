// Whole-character alignment of drawn strokes to reference strokes.
//
// Two alignment methods are implemented, as the spec leaves the choice open:
// - "hungarian": minimum-cost assignment with unmatched strokes allowed (order-free, so it finds
//   swapped strokes directly), followed by explicit merge/split checks;
// - "dp": order-preserving dynamic programming whose operations include merge (one drawn stroke for two
//   consecutive references) and split (two drawn strokes for one reference), followed by pairing up
//   leftovers (which is how a DP alignment finds out-of-order strokes).
// Both end in the same refinement, so the diagnosis downstream does not care which one ran. The
// synthetic suite (test/matcher/synthetic.test.ts) compares them per error type.
import type { Vec2 } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { resample } from "../core/geometry.ts";
import { analyzeReference, evaluate, type JudgeResult, type ReferenceAnalysis } from "./judge.ts";
import { pairCost } from "./costs.ts";
import { assignWithUnmatched } from "./hungarian.ts";

export type AlignmentMethod = "hungarian" | "dp";

/** A group of reference strokes matched to a group of drawn strokes (1:1, merged 2:1 or split 1:2). */
export type Pair = { refs: number[]; drawn: number[]; result: JudgeResult; cost: number };
export type Alignment = { pairs: Pair[]; missing: number[]; extra: number[] };

export type AlignContext = {
  refs: ReferenceAnalysis[];
  refStrokes: Vec2[][];
  drawn: Vec2[][];
  config: Config;
};

/** Points per stroke when strokes are joined for merge/split checks. */
const JOIN_SAMPLES = 32;

function joined(strokes: Vec2[][], indices: number[]): Vec2[] {
  return indices.flatMap((i) => resample(strokes[i], JOIN_SAMPLES));
}

const pairCache = new WeakMap<AlignContext, Map<string, Pair>>();

/** Judges a group of drawn strokes against a group of references (joined end to start). */
export function judgePair(ctx: AlignContext, refs: number[], drawn: number[]): Pair {
  let cache = pairCache.get(ctx);
  if (!cache) {
    cache = new Map();
    pairCache.set(ctx, cache);
  }
  const key = `${refs.join(",")}|${drawn.join(",")}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const reference = refs.length === 1 ? ctx.refs[refs[0]] : analyzeReference(joined(ctx.refStrokes, refs), ctx.config);
  const points = drawn.length === 1 ? ctx.drawn[drawn[0]] : joined(ctx.drawn, drawn);
  const result = evaluate(reference, points, ctx.config);
  const pair = { refs, drawn, result, cost: pairCost(result, ctx.config) };
  cache.set(key, pair);
  return pair;
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

function complete(ctx: AlignContext, pairs: Pair[]): Alignment {
  const usedRefs = new Set(pairs.flatMap((p) => p.refs));
  const usedDrawn = new Set(pairs.flatMap((p) => p.drawn));
  return {
    pairs: pairs.slice().sort((a, b) => a.refs[0] - b.refs[0]),
    missing: range(ctx.refs.length).filter((i) => !usedRefs.has(i)),
    extra: range(ctx.drawn.length).filter((j) => !usedDrawn.has(j)),
  };
}

export function hungarianAlign(ctx: AlignContext): Alignment {
  const cost = range(ctx.refs.length).map((i) => range(ctx.drawn.length).map((j) => judgePair(ctx, [i], [j]).cost));
  const pairs = assignWithUnmatched(cost, ctx.refs.length, ctx.drawn.length, ctx.config.free_unmatched_cost)
    .map(([i, j]) => judgePair(ctx, [i], [j]));
  return complete(ctx, pairs);
}

type Step = { cost: number; from: [number, number]; pair: Pair | null };

/** Order-preserving alignment: match, skip a reference (missing), skip a drawn stroke (extra), merge
 *  (one drawn ↔ two consecutive references), split (two consecutive drawn ↔ one reference). */
export function dpAlign(ctx: AlignContext): Alignment {
  const R = ctx.refs.length;
  const D = ctx.drawn.length;
  const U = ctx.config.free_unmatched_cost;
  const table: Step[][] = range(R + 1).map(() => range(D + 1).map(() => ({ cost: Infinity, from: [0, 0] as [number, number], pair: null })));
  table[0][0].cost = 0;
  const relax = (i: number, j: number, cost: number, from: [number, number], pair: Pair | null): void => {
    if (cost < table[i][j].cost) table[i][j] = { cost, from, pair };
  };
  for (let i = 0; i <= R; i++) {
    for (let j = 0; j <= D; j++) {
      const here = table[i][j].cost;
      if (!Number.isFinite(here)) continue;
      if (i < R) relax(i + 1, j, here + U, [i, j], null);
      if (j < D) relax(i, j + 1, here + U, [i, j], null);
      if (i < R && j < D) {
        const pair = judgePair(ctx, [i], [j]);
        relax(i + 1, j + 1, here + pair.cost, [i, j], pair);
      }
      if (i + 1 < R && j < D) {
        // A merge spends one drawn stroke on two references; it is charged one unmatched cost less
        // than skipping a reference, plus the pair cost, so it wins only when the joined match is good.
        const pair = judgePair(ctx, [i, i + 1], [j]);
        relax(i + 2, j + 1, here + pair.cost + U * 0.5, [i, j], pair);
      }
      if (i < R && j + 1 < D) {
        const pair = judgePair(ctx, [i], [j, j + 1]);
        relax(i + 1, j + 2, here + pair.cost + U * 0.5, [i, j], pair);
      }
    }
  }
  const pairs: Pair[] = [];
  let at: [number, number] = [R, D];
  while (at[0] > 0 || at[1] > 0) {
    const step = table[at[0]][at[1]];
    if (step.pair) pairs.push(step.pair);
    at = step.from;
  }
  return complete(ctx, pairs);
}

const accepted = (pair: Pair | undefined): boolean => pair !== undefined && pair.result.verdict === "ok";

/** Shared refinement after either alignment:
 *  1. pair up leftover references and drawn strokes when that is cheaper than leaving them (finds
 *     strokes drawn out of order after an order-preserving alignment);
 *  2. merged strokes: a drawn stroke that matches two consecutive references joined, where one of them
 *     is missing or rejected;
 *  3. split strokes: two consecutive drawn strokes that match one reference joined. */
export function refine(ctx: AlignContext, alignment: Alignment): Alignment {
  let pairs = alignment.pairs.slice();
  let current = complete(ctx, pairs);

  if (current.missing.length > 0 && current.extra.length > 0) {
    const cost = current.missing.map((i) => current.extra.map((j) => judgePair(ctx, [i], [j]).cost));
    for (const [a, b] of assignWithUnmatched(cost, current.missing.length, current.extra.length, ctx.config.free_unmatched_cost)) {
      pairs.push(judgePair(ctx, [current.missing[a]], [current.extra[b]]));
    }
    current = complete(ctx, pairs);
  }

  const pairOfRef = (i: number): Pair | undefined => pairs.find((p) => p.refs.includes(i));
  const pairOfDrawn = (j: number): Pair | undefined => pairs.find((p) => p.drawn.includes(j));
  const replace = (remove: (Pair | undefined)[], add: Pair): void => {
    pairs = pairs.filter((p) => !remove.includes(p));
    pairs.push(add);
  };

  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (let i = 0; i + 1 < ctx.refs.length && !changed; i++) {
      const a = pairOfRef(i);
      const b = pairOfRef(i + 1);
      if ((accepted(a) && accepted(b)) || (a && a === b)) continue;
      if ((a && a.refs.length > 1) || (b && b.refs.length > 1)) continue;
      const candidates = new Set<number>();
      for (const p of [a, b]) if (p && p.drawn.length === 1) candidates.add(p.drawn[0]);
      for (const j of complete(ctx, pairs).extra) candidates.add(j);
      for (const j of candidates) {
        const merged = judgePair(ctx, [i, i + 1], [j]);
        if (merged.result.verdict !== "ok") continue;
        replace([a, b, pairOfDrawn(j)], merged);
        changed = true;
        break;
      }
    }
    for (let j = 0; j + 1 < ctx.drawn.length && !changed; j++) {
      const a = pairOfDrawn(j);
      const b = pairOfDrawn(j + 1);
      if ((accepted(a) && accepted(b)) || (a && a === b)) continue;
      if ((a && a.drawn.length > 1) || (b && b.drawn.length > 1)) continue;
      const candidates = new Set<number>();
      for (const p of [a, b]) if (p && p.refs.length === 1) candidates.add(p.refs[0]);
      for (const i of complete(ctx, pairs).missing) candidates.add(i);
      for (const i of candidates) {
        const split = judgePair(ctx, [i], [j, j + 1]);
        if (split.result.verdict !== "ok") continue;
        replace([a, b, pairOfRef(i)], split);
        changed = true;
        break;
      }
    }
    if (!changed) break;
  }
  return complete(ctx, pairs);
}

export function align(ctx: AlignContext, method: AlignmentMethod): Alignment {
  return refine(ctx, method === "dp" ? dpAlign(ctx) : hungarianAlign(ctx));
}

/** Total cost of an alignment (pairs + unmatched strokes): how well a drawing fits a character. */
export function alignmentCost(alignment: Alignment, config: Config): number {
  return alignment.pairs.reduce((sum, p) => sum + p.cost, 0)
    + (alignment.missing.length + alignment.extra.length) * config.free_unmatched_cost;
}
