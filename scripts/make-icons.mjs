// Generates the PWA icons (public/icons/icon.svg, icon-192.png, icon-512.png) without dependencies:
// a dark rounded square with an orange "air stroke" and a fingertip dot. Run once; outputs are committed.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "icons");
mkdirSync(out, { recursive: true });

// Geometry in a 100×100 box.
const BG = [20, 22, 26];
const FG = [255, 180, 84];
const DOT = [127, 209, 255];
const stroke = [];
for (let i = 0; i <= 40; i++) {
  const t = i / 40;
  // a "の"-like swirl: one loop that sweeps out to the right
  const a = Math.PI * (0.15 + 1.9 * t);
  const r = 22 + 10 * t;
  stroke.push([50 + r * Math.cos(a) * (1 - 0.25 * t), 52 - r * Math.sin(a) * 0.95]);
}
const dot = [76, 30];

writeFileSync(join(out, "icon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<rect width="100" height="100" rx="22" fill="rgb(${BG})"/>
<polyline points="${stroke.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}" fill="none" stroke="rgb(${FG})" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="${dot[0]}" cy="${dot[1]}" r="7" fill="rgb(${DOT})"/>
</svg>
`);

function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size) {
  const s = size / 100;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cover = (d, r) => Math.max(0, Math.min(1, r - d + 0.5));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / s, py = (y + 0.5) / s;
      // rounded square mask
      const cx = Math.max(Math.abs(px - 50) - 28, 0), cy = Math.max(Math.abs(py - 50) - 28, 0);
      const alpha = cover(Math.hypot(cx, cy) * s, 22 * s);
      let col = BG;
      let d = Infinity;
      for (let i = 1; i < stroke.length; i++) d = Math.min(d, segDist(px, py, stroke[i - 1], stroke[i]));
      const f = cover(d * s, 4.5 * s);
      col = col.map((v, k) => v + (FG[k] - v) * f);
      const g = cover(Math.hypot(px - dot[0], py - dot[1]) * s, 7 * s);
      col = col.map((v, k) => v + (DOT[k] - v) * g);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = Math.round(col[0]);
      raw[o + 1] = Math.round(col[1]);
      raw[o + 2] = Math.round(col[2]);
      raw[o + 3] = Math.round(alpha * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

for (const size of [192, 512]) writeFileSync(join(out, `icon-${size}.png`), png(size));
console.log(`make-icons: icons written to ${out}`);
