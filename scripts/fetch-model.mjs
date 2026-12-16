// Downloads the MediaPipe hand landmarker model once into public/models (the file is committed,
// so builds and phones never depend on Google's CDN).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "public", "models", "hand_landmarker.task");
if (existsSync(target) && !process.argv.includes("--force")) {
  console.log(`fetch-model: ${target} already present (--force to re-download)`);
  process.exit(0);
}
mkdirSync(dirname(target), { recursive: true });
const response = await fetch(URL);
if (!response.ok) throw new Error(`fetch-model: HTTP ${response.status} for ${URL}`);
const bytes = Buffer.from(await response.arrayBuffer());
writeFileSync(target, bytes);
console.log(`fetch-model: ${bytes.length} bytes -> ${target}`);
