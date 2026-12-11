// Renders the app icon (the Claude spark on an orange rounded square) into desktop/ccwebui.ico.
// The spark's geometry is read from web/src/components/Logo.tsx, so the icon matches the in-app logo.
//
// Usage: node desktop/make-icon.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const logo = readFileSync(resolve(here, '..', 'web', 'src', 'components', 'Logo.tsx'), 'utf8');
const RAYS = [...logo.matchAll(/\{ angle: (\d+), length: ([\d.]+), width: ([\d.]+) \}/g)].map((m) => ({
  angle: (Number(m[1]) * Math.PI) / 180,
  length: Number(m[2]),
  width: Number(m[3]),
}));
const HUB = Number(logo.match(/HUB_RADIUS = ([\d.]+)/)?.[1]);
if (RAYS.length !== 12 || !HUB) throw new Error('could not read the spark geometry from Logo.tsx');

const BACKGROUND = [0xd9, 0x77, 0x57]; // --c-accent
const SPARK = [0xfd, 0xf8, 0xf3];
const SIZES = [16, 20, 24, 32, 40, 48, 64, 256];

/** Whether a point (logo units, centered, y down) lies in the spark; same shapes as ray() in Logo.tsx. */
function inSpark(x, y) {
  if (x * x + y * y <= HUB * HUB) return true;
  for (const r of RAYS) {
    // Undo the ray's rotate(angle) so it points straight up.
    const c = Math.cos(r.angle);
    const s = Math.sin(r.angle);
    const px = x * c + y * s;
    const py = -x * s + y * c;
    const tip = 3 + 43 * r.length;
    const w = 5.4 * r.width;
    const capY = w - tip;
    if (py <= -3 && py >= capY) {
      const half = 1.5 + ((w - 1.5) * (-3 - py)) / (-3 - capY);
      if (Math.abs(px) <= half) return true;
    } else if (py < capY && px * px + (py - capY) ** 2 <= w * w) {
      return true;
    }
  }
  return false;
}

/** Whether a point (0..1 square) lies in the rounded square. */
function inSquare(u, v, radius) {
  const dx = Math.max(radius - u, 0, u - (1 - radius));
  const dy = Math.max(radius - v, 0, v - (1 - radius));
  return dx * dx + dy * dy <= radius * radius;
}

function render(size) {
  const ss = size <= 32 ? 8 : 4; // supersamples per axis
  // Small icons get a slightly bigger spark so the rays don't vanish.
  const sparkScale = size <= 24 ? 0.84 : 0.76;
  const pixels = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let cover = 0;
      let spark = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (px + (sx + 0.5) / ss) / size;
          const v = (py + (sy + 0.5) / ss) / size;
          if (!inSquare(u, v, 0.22)) continue;
          cover++;
          if (inSpark(((u - 0.5) * 100) / sparkScale, ((v - 0.5) * 100) / sparkScale)) spark++;
        }
      }
      const i = (py * size + px) * 4;
      const t = cover ? spark / cover : 0;
      for (let k = 0; k < 3; k++) pixels[i + k] = Math.round(BACKGROUND[k] + (SPARK[k] - BACKGROUND[k]) * t);
      pixels[i + 3] = Math.round((255 * cover) / (ss * ss));
    }
  }
  return png(size, pixels);
}

// ---- PNG and ICO encoding ----

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function png(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** An ICO holding PNG images (supported since Windows Vista). */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, n) => {
    const e = 6 + 16 * n;
    head[e] = size >= 256 ? 0 : size;
    head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4); // planes
    head.writeUInt16LE(32, e + 6); // bits per pixel
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.data)]);
}

const images = SIZES.map((size) => ({ size, data: render(size) }));
const out = join(here, 'ccwebui.ico');
writeFileSync(out, ico(images));
console.log(`wrote ${out} (${SIZES.join(', ')} px)`);
if (process.argv.includes('--png')) {
  for (const { size, data } of images) writeFileSync(join(here, `icon-${size}.png`), data);
}
