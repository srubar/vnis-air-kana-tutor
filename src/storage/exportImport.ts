// Export to and import from a JSON file: the main source for tuning and the evaluation.
// On phones the export goes through the share sheet when the browser can share files.
import { LOG_FORMAT, LOG_FORMAT_VERSION, type AttemptLogEntry, type LogExport, type RaterVerdict } from "./logTypes.ts";
import type { LearnerModel } from "../tutor/learnerModel.ts";

export function buildExport(attempts: AttemptLogEntry[], ratings: RaterVerdict[], learner: LearnerModel | undefined, nowMs: number): LogExport {
  return { format: LOG_FORMAT, version: LOG_FORMAT_VERSION, exportedAt: nowMs, attempts, ratings, learner };
}

/** Parses and validates an export file; throws with a readable message on anything else. */
export function parseExport(text: string): LogExport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Not a JSON file");
  }
  const d = data as Partial<LogExport>;
  if (!d || d.format !== LOG_FORMAT || !Array.isArray(d.attempts)) throw new Error("Not an Air Kana Tutor log export");
  if ((d.version ?? 0) > LOG_FORMAT_VERSION) throw new Error(`Export version ${d.version} is newer than this app understands`);
  return { format: LOG_FORMAT, version: d.version ?? 1, exportedAt: d.exportedAt ?? 0, attempts: d.attempts, ratings: d.ratings ?? [], learner: d.learner };
}

/** Merges imported attempts and ratings into existing ones, de-duplicated by id. */
export function mergeExports(existing: { attempts: AttemptLogEntry[]; ratings: RaterVerdict[] }, incoming: LogExport): {
  attempts: AttemptLogEntry[]; ratings: RaterVerdict[]; added: number;
} {
  const byId = new Map(existing.attempts.map((a) => [a.id, a]));
  let added = 0;
  for (const a of incoming.attempts) {
    if (!byId.has(a.id)) added++;
    byId.set(a.id, a);
  }
  const ratings = new Map(existing.ratings.map((r) => [r.attemptId, r]));
  for (const r of incoming.ratings) ratings.set(r.attemptId, r);
  return { attempts: [...byId.values()].sort((a, b) => a.createdAt - b.createdAt), ratings: [...ratings.values()], added };
}

/** Saves the export: share sheet on phones when supported, a download otherwise. */
export function saveExport(data: LogExport, fileName: string): Promise<"shared" | "downloaded"> {
  return saveJson(data, fileName);
}

/** Saves any JSON file: share sheet on phones when supported, a download otherwise. */
export async function saveJson(data: unknown, fileName: string): Promise<"shared" | "downloaded"> {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const file = new File([blob], fileName, { type: "application/json" });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return "shared";
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return "shared";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "downloaded";
}

/** Opens a file picker and returns the chosen file's text. */
export function pickFileText(accept = "application/json,.json"): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => resolve(input.files?.[0] ? await input.files[0].text() : null);
    input.click();
  });
}
