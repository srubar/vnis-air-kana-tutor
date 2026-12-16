// Reference analyses per character, cached per config version (analysis depends on hook thresholds).
import type { Vec2 } from "../core/types.ts";
import { configVersion, type Config } from "../core/config.ts";
import { analyzeReference, type ReferenceAnalysis } from "./judge.ts";

const cache = new Map<string, ReferenceAnalysis[]>();

export function analyzeCharacter(char: string, strokes: readonly Vec2[][], config: Config): ReferenceAnalysis[] {
  const key = `${char}|${strokes.length}|${configVersion(config)}`;
  let analyses = cache.get(key);
  if (!analyses) {
    analyses = strokes.map((stroke) => analyzeReference(stroke, config));
    if (cache.size > 2000) cache.clear();
    cache.set(key, analyses);
  }
  return analyses;
}
