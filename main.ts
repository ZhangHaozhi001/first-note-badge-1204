// main.ts — FIRST NOTE: Badge Presentation Sprint (program/v1 entry).
//
// The entry is one genuine screenshot: the Detail Passport section of the
// entrant's SYMPHONY profile page, rendered from the live contracts after
// the FIRST NOTE badge was earned (Prelude Pass No. 921, badge token 391).
// The screenshot ships untouched as assets/detail-passport.png; this
// program only arranges it onto the 1024x1024 entry canvas:
//
//   - top panel:    cover, melody staff and identity fields of the passport
//   - a thin gold rule
//   - bottom panel: the Soundcheck stamps row, FIRST NOTE earned in gold
//   - a short caption naming the badge and the Pass number
//
// Panel pixels are the screenshot's own pixels (bilinear-scaled only —
// nothing redrawn, nothing retouched). Output: /output/entry.png,
// exactly 1024x1024 and under the 1 MiB gate.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync, deflateSync } from "node:zlib";

// ------------------------------------------------------------- PNG decode

type Img = { w: number; h: number; px: Uint8Array }; // RGBA, row-major

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buf: Buffer): Img {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("asset is not a PNG");
  let off = 8, w = 0, h = 0, depth = 0, ctype = 0, interlace = 0;
  const idat: Buffer[] = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      depth = data[8]; ctype = data[9]; interlace = data[12];
    } else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (depth !== 8 || interlace !== 0 || (ctype !== 2 && ctype !== 6))
    throw new Error(`unsupported PNG flavour: depth=${depth} ctype=${ctype} interlace=${interlace}`);
  const ch = ctype === 6 ? 4 : 3;
  const stride = w * ch;
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(w * h * 4);
  const prev = new Uint8Array(stride);
  const line = new Uint8Array(stride);
  let pos = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[pos];
    for (let i = 0; i < stride; i++) {
      const v = raw[pos + 1 + i];
      const a = i >= ch ? line[i - ch] : 0;
      const b = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      let r = v;
      if (filter === 1) r = (v + a) & 255;
      else if (filter === 2) r = (v + b) & 255;
      else if (filter === 3) r = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) r = (v + paeth(a, b, c)) & 255;
      line[i] = r;
    }
    pos += 1 + stride;
    for (let x = 0; x < w; x++) {
      const s = x * ch, d = (y * w + x) * 4;
      out[d] = line[s]; out[d + 1] = line[s + 1]; out[d + 2] = line[s + 2];
      out[d + 3] = ch === 4 ? line[s + 3] : 255;
    }
    prev.set(line);
  }
  return { w, h, px: out };
}

// ------------------------------------------------------------- PNG encode

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(img: Img): Buffer {
  const { w, h, px } = img;
  const stride = w * 4;
  const filtered = Buffer.alloc(h * (stride + 1));
  // per-row filter choice: try None/Sub/Up/Paeth, keep the row whose
  // signed bytes have the smallest absolute sum (the usual heuristic)
  const prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const row = px.subarray(y * stride, (y + 1) * stride);
    let bestFilter = 0, bestScore = Infinity, bestRow: Uint8Array | null = null;
    for (const f of [0, 1, 2, 4]) {
      const cand = new Uint8Array(stride);
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 4 ? row[i - 4] : 0;
        const b = prev[i];
        const c = i >= 4 ? prev[i - 4] : 0;
        let v = row[i];
        if (f === 1) v = (v - a) & 255;
        else if (f === 2) v = (v - b) & 255;
        else if (f === 4) v = (v - paeth(a, b, c)) & 255;
        cand[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) { bestScore = score; bestFilter = f; bestRow = cand; }
    }
    const at = y * (stride + 1);
    filtered[at] = bestFilter;
    filtered.set(bestRow!, at + 1);
    prev.set(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const idat = deflateSync(filtered, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------- image operations

function fillRect(img: Img, x: number, y: number, w: number, h: number, r: number, g: number, b: number): void {
  for (let yy = Math.max(0, y); yy < Math.min(img.h, y + h); yy++)
    for (let xx = Math.max(0, x); xx < Math.min(img.w, x + w); xx++) {
      const d = (yy * img.w + xx) * 4;
      img.px[d] = r; img.px[d + 1] = g; img.px[d + 2] = b; img.px[d + 3] = 255;
    }
}

// bilinear-blit a source rectangle into a destination rectangle
function blit(src: Img, sx: number, sy: number, sw: number, sh: number,
              dst: Img, dx: number, dy: number, dw: number, dh: number): void {
  for (let j = 0; j < dh; j++) {
    const fy = sy + (j + 0.5) * (sh / dh) - 0.5;
    const y0 = Math.floor(fy), y1 = Math.min(src.h - 1, y0 + 1);
    const wy = Math.min(1, Math.max(0, fy - y0));
    const cy0 = Math.min(src.h - 1, Math.max(0, y0));
    for (let i = 0; i < dw; i++) {
      const fx = sx + (i + 0.5) * (sw / dw) - 0.5;
      const x0 = Math.floor(fx), x1 = Math.min(src.w - 1, x0 + 1);
      const wx = Math.min(1, Math.max(0, fx - x0));
      const cx0 = Math.min(src.w - 1, Math.max(0, x0));
      const d = ((dy + j) * dst.w + (dx + i)) * 4;
      for (let k = 0; k < 4; k++) {
        const p00 = src.px[(cy0 * src.w + cx0) * 4 + k];
        const p10 = src.px[(cy0 * src.w + x1) * 4 + k];
        const p01 = src.px[(y1 * src.w + cx0) * 4 + k];
        const p11 = src.px[(y1 * src.w + x1) * 4 + k];
        const top = p00 + (p10 - p00) * wx;
        const bot = p01 + (p11 - p01) * wx;
        dst.px[d + k] = Math.round(top + (bot - top) * wy);
      }
    }
  }
}

// ------------------------------------------------------------- tiny font
// 5x7 glyphs, one byte per row, bit 4 = leftmost pixel. Only the characters
// the caption needs.

const FONT: Record<string, number[]> = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  D: [0x1e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1e],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  "4": [0x04, 0x0c, 0x14, 0x1f, 0x04, 0x04, 0x04],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x01, 0x1e],
  ".": [0x00, 0x00, 0x00, 0x00, 0x00, 0x0c, 0x0c],
  "·": [0x00, 0x00, 0x0c, 0x0c, 0x00, 0x00, 0x00],
  " ": [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
};

function drawText(img: Img, text: string, cx: number, y: number, scale: number,
                 r: number, g: number, b: number): void {
  const advance = 6 * scale;
  const totalW = text.length * advance - scale;
  let x = Math.round(cx - totalW / 2);
  for (const ch of text) {
    const glyph = FONT[ch] || FONT[" "];
    for (let row = 0; row < 7; row++)
      for (let col = 0; col < 5; col++)
        if (glyph[row] & (1 << (4 - col)))
          fillRect(img, x + col * scale, y + row * scale, scale, scale, r, g, b);
    x += advance;
  }
}

// ------------------------------------------------------------- composition

const SIZE = 1024;
const here = dirname(fileURLToPath(import.meta.url));
const assetPath = [
  join(here, "assets", "detail-passport.png"),
  join(process.cwd(), "assets", "detail-passport.png"),
].find((p) => existsSync(p));
if (!assetPath) throw new Error("assets/detail-passport.png not found");

const src = decodePng(readFileSync(assetPath));
if (src.w !== 1860 || src.h !== 2626)
  throw new Error(`unexpected screenshot size ${src.w}x${src.h}`);

// canvas background sampled from the passport's own corner, so the two
// panels sit on the document's native navy
const bg: [number, number, number] = [src.px[0], src.px[1], src.px[2]];
const canvas: Img = { w: SIZE, h: SIZE, px: new Uint8Array(SIZE * SIZE * 4) };
fillRect(canvas, 0, 0, SIZE, SIZE, bg[0], bg[1], bg[2]);

const scale = SIZE / src.w; // 1024 / 1860 = 0.5505

// top panel: source rows 0..1080 — cover, melody, identity fields
// (ends in the navy gap above the Participation Record heading)
const topY = 40;
const topH = Math.round(1080 * scale); // 595
blit(src, 0, 0, src.w, 1080, canvas, 0, topY, SIZE, topH);

// gold rule in the passport's own gold
const gold: [number, number, number] = [216, 169, 60];
const ruleY = topY + topH + 5;
fillRect(canvas, 24, ruleY, SIZE - 48, 2, gold[0], gold[1], gold[2]);

// bottom panel: source rows 1560..2050 — the Soundcheck stamps heading,
// the stamp row (FIRST NOTE earned, in gold) and its note line; the crop
// stops before the VERS box that follows in the document
const botY = ruleY + 9;
const botH = Math.round(490 * scale); // 270
blit(src, 0, 1560, src.w, 490, canvas, 0, botY, SIZE, botH);

// two-line caption under the stamps panel: the badge line in gold, the
// personal melody in the page's muted periwinkle
const pale: [number, number, number] = [168, 182, 221];
drawText(canvas, "FIRST NOTE · DAY 1 EARNED · PASSPORT NO. 921", SIZE / 2, botY + botH + 12, 3, gold[0], gold[1], gold[2]);
drawText(canvas, "D4 · E4 · E5 · A5 · C5 · C5 · E4 · D4", SIZE / 2, botY + botH + 42, 3, pale[0], pale[1], pale[2]);

// ---------------------------------------------------------------- output

const outDir = "/output";
mkdirSync(outDir, { recursive: true });
for (const name of readdirSync(outDir)) rmSync(join(outDir, name), { recursive: true, force: true });
const png = encodePng(canvas);
writeFileSync(join(outDir, "entry.png"), png);

// read-back self-check against the published gate
const back = readFileSync(join(outDir, "entry.png"));
const bw = back.readUInt32BE(16), bh = back.readUInt32BE(20);
if (bw !== SIZE || bh !== SIZE) throw new Error(`entry is ${bw}x${bh}, gate wants 1024x1024`);
if (back.length > 1024 * 1024) throw new Error(`entry is ${back.length} bytes, gate wants <= 1048576`);
console.log(`entry.png written: ${bw}x${bh}, ${back.length} bytes`);
