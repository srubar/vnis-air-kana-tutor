// Copies the MediaPipe WASM runtime into public/ so the app serves it itself (offline, fast on phones).
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const target = join(root, "public", "mediapipe", "wasm");
if (!existsSync(source)) {
  console.warn("copy-mediapipe: @mediapipe/tasks-vision not installed yet, skipping");
  process.exit(0);
}
mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });
console.log(`copy-mediapipe: ${source} -> ${target}`);
