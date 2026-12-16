// Every attempt is written through a LogSink. The only sink for now is IndexedDB; an
// upload sink (Firebase, a Cloudflare Worker) can be added by implementing this interface, without
// changes elsewhere — the app writes to whatever sinks it was given.
import type { AttemptLogEntry } from "./logTypes.ts";
import { putAttempts } from "./db.ts";

export interface LogSink {
  readonly name: string;
  write(entry: AttemptLogEntry): Promise<void>;
}

export class IndexedDbSink implements LogSink {
  readonly name = "indexeddb";

  write(entry: AttemptLogEntry): Promise<void> {
    return putAttempts([entry]);
  }
}

/** Writes to every sink; one failing sink does not stop the others. Returns the failures. */
export async function writeAll(sinks: readonly LogSink[], entry: AttemptLogEntry): Promise<{ sink: string; error: unknown }[]> {
  const results = await Promise.allSettled(sinks.map((s) => s.write(entry)));
  return results.flatMap((r, i) => (r.status === "rejected" ? [{ sink: sinks[i].name, error: r.reason }] : []));
}
