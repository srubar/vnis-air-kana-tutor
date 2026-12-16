// New kana are introduced a few at a time: in random order from the whole script (new_order "random",
// the default), or in gojūon rows where a new row unlocks when the current one is mostly passed.
import type { Script } from "../core/types.ts";
import type { Config } from "../core/config.ts";
import { ROWS, type KanaRow } from "../data/rows.ts";
import type { LearnerModel } from "./learnerModel.ts";

const passedOnce = (model: LearnerModel, char: string): boolean => (model.chars[char]?.passes ?? 0) > 0;

/** Rows open for new characters: the first row of the enabled scripts, and every row after one that
 *  has at least row_unlock_ratio of its characters passed once. */
export function unlockedRows(model: LearnerModel, config: Config, scripts: readonly Script[]): KanaRow[] {
  const rows = ROWS.filter((r) => scripts.includes(r.script));
  const unlocked: KanaRow[] = [];
  for (const row of rows) {
    unlocked.push(row);
    const passed = row.chars.filter((c) => passedOnce(model, c)).length;
    if (passed / row.chars.length < config.row_unlock_ratio) break;
  }
  return unlocked;
}

/** Characters never attempted that may be introduced next: every one of the enabled scripts in random
 *  order mode, else those in unlocked rows, in teaching order. Callers pick at random in random mode. */
export function newCandidates(model: LearnerModel, config: Config, scripts: readonly Script[]): string[] {
  const rows = config.new_order === "random" ? ROWS.filter((r) => scripts.includes(r.script)) : unlockedRows(model, config, scripts);
  return rows.flatMap((r) => r.chars).filter((c) => !model.chars[c]);
}
