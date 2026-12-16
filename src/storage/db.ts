// IndexedDB storage: learner model, attempt log, rater verdicts and settings.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { AttemptLogEntry, RaterVerdict } from "./logTypes.ts";

interface TutorDB extends DBSchema {
  kv: { key: string; value: unknown };
  attempts: { key: string; value: AttemptLogEntry; indexes: { createdAt: number } };
  ratings: { key: string; value: RaterVerdict };
}

let dbPromise: Promise<IDBPDatabase<TutorDB>> | null = null;

export function db(): Promise<IDBPDatabase<TutorDB>> {
  dbPromise ??= openDB<TutorDB>("air-kana-tutor", 1, {
    upgrade(database) {
      database.createObjectStore("kv");
      const attempts = database.createObjectStore("attempts", { keyPath: "id" });
      attempts.createIndex("createdAt", "createdAt");
      database.createObjectStore("ratings", { keyPath: "attemptId" });
    },
  });
  return dbPromise;
}

export async function getValue<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get("kv", key)) as T | undefined;
}

export async function setValue(key: string, value: unknown): Promise<void> {
  await (await db()).put("kv", value, key);
}

export async function allAttempts(): Promise<AttemptLogEntry[]> {
  return (await db()).getAllFromIndex("attempts", "createdAt");
}

export async function putAttempts(entries: AttemptLogEntry[]): Promise<void> {
  const tx = (await db()).transaction("attempts", "readwrite");
  await Promise.all([...entries.map((e) => tx.store.put(e)), tx.done]);
}

export async function countAttempts(): Promise<number> {
  return (await db()).count("attempts");
}

export async function allRatings(): Promise<RaterVerdict[]> {
  return (await db()).getAll("ratings");
}

export async function putRatings(ratings: RaterVerdict[]): Promise<void> {
  const tx = (await db()).transaction("ratings", "readwrite");
  await Promise.all([...ratings.map((r) => tx.store.put(r)), tx.done]);
}

export async function clearAll(): Promise<void> {
  const database = await db();
  await Promise.all([database.clear("kv"), database.clear("attempts"), database.clear("ratings")]);
}

/** Asks the browser not to evict our data; resolves to whether that was granted. */
export async function requestPersistence(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}
