// PNG read and write, with no dependencies (Deno's built-in zlib streams).
//
// Reads 8-bit, non-interlaced PNGs of colour types 0 (grey), 2 (RGB), 3 (palette, with
// tRNS), 4 (grey + alpha) and 6 (RGBA); anything else is `bad-png`. Writes colour type 6.
// Pixels are straight (not premultiplied) RGBA, row-major.

import { CommandError } from "./output.ts";

export interface Rgba {
  w: number;
  h: number;
  /** w*h*4 bytes, RGBA, row-major. */
  data: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

class BadPng extends CommandError {
  constructor(why: string) {
    super("bad-png", why);
  }
}

/** Decodes a PNG; `bad-png` (message without the path) when it can't. */
export async function decodePng(bytes: Uint8Array): Promise<Rgba> {
  if (bytes.length < 8 || SIGNATURE.some((b, i) => bytes[i] !== b)) throw new BadPng("not a PNG (bad signature)");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let ihdr: { w: number; h: number; depth: number; type: number; interlace: number } | null = null;
  let plte: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let ended = false;
  while (pos + 12 <= bytes.length) {
    const len = view.getUint32(pos);
    if (pos + 12 + len > bytes.length) throw new BadPng("truncated chunk");
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const body = bytes.subarray(pos + 8, pos + 8 + len);
    const crc = view.getUint32(pos + 8 + len);
    if (crc32(bytes.subarray(pos + 4, pos + 8 + len)) !== crc) throw new BadPng(`bad CRC in ${type}`);
    pos += 12 + len;
    if (!ihdr && type !== "IHDR") throw new BadPng("IHDR is not the first chunk");
    if (type === "IHDR") {
      const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
      ihdr = { w: v.getUint32(0), h: v.getUint32(4), depth: body[8], type: body[9], interlace: body[12] };
    } else if (type === "PLTE") plte = body.slice();
    else if (type === "tRNS") trns = body.slice();
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") {
      ended = true;
      break;
    }
  }
  if (!ihdr) throw new BadPng("no IHDR");
  if (!ended) throw new BadPng("no IEND");
  const { w, h, depth, type, interlace } = ihdr;
  if (depth !== 8) throw new BadPng(`bit depth ${depth} (only 8 is supported)`);
  if (!(type in CHANNELS)) throw new BadPng(`colour type ${type}`);
  if (interlace !== 0) throw new BadPng("interlaced (not supported)");
  if (type === 3 && !plte) throw new BadPng("palette image without PLTE");
  if (idat.length === 0) throw new BadPng("no IDAT");

  const joined = new Uint8Array(idat.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of idat) joined.set(c, (o += c.length) - c.length);
  let raw: Uint8Array;
  try {
    raw = await through(joined, new DecompressionStream("deflate"));
  } catch (e) {
    throw new BadPng(`bad image data: ${(e as Error).message}`);
  }
  const bpp = CHANNELS[type];
  const stride = w * bpp;
  if (raw.length < h * (stride + 1)) throw new BadPng("image data too short");

  const px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = px.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= bpp ? prev[x - bpp] : 0;
      let p: number;
      switch (filter) {
        case 0: p = 0; break;
        case 1: p = a; break;
        case 2: p = b; break;
        case 3: p = (a + b) >> 1; break;
        case 4: {
          const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
          p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default:
          throw new BadPng(`bad filter ${filter} on row ${y}`);
      }
      row[x] = (src[x] + p) & 0xff;
    }
  }

  const data = new Uint8Array(w * h * 4);
  const key = trns && (type === 0 || type === 2) ? trns : null; // a 16-bit sample a channel
  for (let i = 0; i < w * h; i++) {
    const s = i * bpp, d = i * 4;
    let r: number, g: number, b: number, al = 255;
    switch (type) {
      case 0:
        r = g = b = px[s];
        if (key && key.length >= 2 && px[s] === key[1]) al = 0;
        break;
      case 2:
        r = px[s], g = px[s + 1], b = px[s + 2];
        if (key && key.length >= 6 && r === key[1] && g === key[3] && b === key[5]) al = 0;
        break;
      case 3: {
        const k = px[s];
        if (k * 3 + 2 >= plte!.length) throw new BadPng(`palette index ${k} out of range`);
        r = plte![k * 3], g = plte![k * 3 + 1], b = plte![k * 3 + 2];
        if (trns && k < trns.length) al = trns[k];
        break;
      }
      case 4:
        r = g = b = px[s], al = px[s + 1];
        break;
      default:
        r = px[s], g = px[s + 1], b = px[s + 2], al = px[s + 3];
    }
    data[d] = r, data[d + 1] = g, data[d + 2] = b, data[d + 3] = al;
  }
  return { w, h, data };
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  v.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** Encodes RGBA as an 8-bit colour type 6 PNG. */
export async function encodePng(img: Rgba): Promise<Uint8Array> {
  const { w, h, data } = img;
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, w);
  v.setUint32(4, h);
  ihdr[8] = 8, ihdr[9] = 6;
  const stride = w * 4;
  const raw = new Uint8Array(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    // Filter 1 (sub): small and deterministic; pixel-art rows compress well with it.
    const o = y * (stride + 1);
    raw[o] = 1;
    for (let x = 0; x < stride; x++) {
      const cur = data[y * stride + x], left = x >= 4 ? data[y * stride + x - 4] : 0;
      raw[o + 1 + x] = (cur - left) & 0xff;
    }
  }
  const parts = [
    new Uint8Array(SIGNATURE),
    chunk("IHDR", ihdr),
    chunk("IDAT", await through(raw, new CompressionStream("deflate"))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, (o += p.length) - p.length);
  return out;
}

export async function readPng(path: string): Promise<Rgba> {
  let bytes: Uint8Array;
  try {
    bytes = await Deno.readFile(path);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) throw new CommandError("unknown-file", `no such file: ${path}`);
    throw e;
  }
  try {
    return await decodePng(bytes);
  } catch (e) {
    if (e instanceof BadPng) throw new CommandError("bad-png", `${path}: ${e.message}`);
    throw e;
  }
}

export async function writePng(path: string, img: Rgba): Promise<void> {
  await Deno.writeFile(path, await encodePng(img));
}
