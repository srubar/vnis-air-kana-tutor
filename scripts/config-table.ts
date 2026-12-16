// Prints the config parameter table (key, section, default, range, meaning) as Markdown for the README.
//   npm run config-table [-- --set key=value ...]   (with --set: adds a "tuned" column)
import { fromOverrides, isChoiceParam, isNumberParam, PARAM_KEYS, PARAMS, SECTION_TITLES, SOURCE_DEFAULTS } from "../src/core/config.ts";

const args = process.argv.slice(2);
const overrides: Record<string, string> = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--set") {
    const [key, value] = args[++i].split("=");
    overrides[key] = value;
  }
}
const tuned = Object.keys(overrides).length > 0 ? fromOverrides(overrides) : null;

const lines = [
  `| key | section | default | range | ${tuned ? "tuned | " : ""}per-source | meaning |`,
  `| --- | --- | --- | --- | ${tuned ? "--- | " : ""}--- | --- |`,
];
for (const key of PARAM_KEYS) {
  const spec = PARAMS[key];
  const range = isNumberParam(spec) ? `${spec.min} – ${spec.max} (step ${spec.step})` : isChoiceParam(spec) ? spec.options.join(" / ") : "on / off";
  const perSource = (Object.keys(SOURCE_DEFAULTS) as (keyof typeof SOURCE_DEFAULTS)[])
    .filter((s) => key in SOURCE_DEFAULTS[s]).map((s) => `${s}: ${String(SOURCE_DEFAULTS[s][key])}`).join(", ");
  lines.push(`| \`${key}\` | ${SECTION_TITLES[spec.section]} | ${String(spec.default)} | ${range} | ${tuned ? `${String(tuned[key])} | ` : ""}${perSource || "–"} | ${spec.help} |`);
}
console.log(lines.join("\n"));
