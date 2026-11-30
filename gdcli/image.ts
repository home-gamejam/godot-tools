// Image operations on `Rgba` (png.ts): alpha grids, comparison, diff pictures, and the
// small drawing helpers sprite rendering and previews use. Pure TypeScript.

import type { Rgba } from "./png.ts";

export type { Rgba } from "./png.ts";

/** Coverage grid: one string per row, one char per pixel: "#" alpha 255, "+" partial, "." alpha 0. */
export type AlphaGrid = { w: number; h: number; rows: string[] };

export interface CompareResult {
  identical: boolean;
  sizeEqual: boolean;
  a: { w: number; h: number };
  b: { w: number; h: number };
  /** Pixels that differ, over the union of both canvases. */
  changed: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
}

export type Color = [number, number, number, number];
export const TRANSPARENT: Color = [0, 0, 0, 0];

export function blank(w: number, h: number): Rgba {
  return { w, h, data: new Uint8Array(w * h * 4) };
}

export function clone(img: Rgba): Rgba {
  return { w: img.w, h: img.h, data: img.data.slice() };
}

export function get(img: Rgba, x: number, y: number): Color {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return TRANSPARENT;
  const i = (y * img.w + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
}

/** Replaces a pixel (no blending); outside the image does nothing. */
export function set(img: Rgba, x: number, y: number, c: Color): void {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  img.data.set(c, (y * img.w + x) * 4);
}

/** Pixels equal: the same RGBA, or both fully transparent (whatever their RGB). */
export function samePixel(a: Color, b: Color): boolean {
  if (a[3] === 0 && b[3] === 0) return true;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

export function alphaGrid(img: Rgba, rect?: [number, number, number, number]): AlphaGrid {
  const [x0, y0, w, h] = rect ?? [0, 0, img.w, img.h];
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = "";
    for (let x = 0; x < w; x++) {
      const a = get(img, x0 + x, y0 + y)[3];
      row += a === 255 ? "#" : a === 0 ? "." : "+";
    }
    rows.push(row);
  }
  return { w, h, rows };
}

export function compare(a: Rgba, b: Rgba): CompareResult {
  const w = Math.max(a.w, b.w), h = Math.max(a.h, b.h);
  let changed = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (samePixel(get(a, x, y), get(b, x, y))) continue;
      changed++;
      x0 = Math.min(x0, x), y0 = Math.min(y0, y), x1 = Math.max(x1, x), y1 = Math.max(y1, y);
    }
  }
  const sizeEqual = a.w === b.w && a.h === b.h;
  return {
    identical: sizeEqual && changed === 0,
    sizeEqual,
    a: { w: a.w, h: a.h },
    b: { w: b.w, h: b.h },
    changed,
    bbox: changed ? { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } : null,
  };
}

export const MAGENTA: Color = [255, 0, 255, 255];

/** `a` dimmed (a third of its alpha) with every pixel that differs from `b` magenta, over both canvases. */
export function diffImage(a: Rgba, b: Rgba): Rgba {
  const out = blank(Math.max(a.w, b.w), Math.max(a.h, b.h));
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const pa = get(a, x, y);
      if (!samePixel(pa, get(b, x, y))) set(out, x, y, MAGENTA);
      else if (pa[3]) set(out, x, y, [pa[0], pa[1], pa[2], Math.round(pa[3] / 3)]);
    }
  }
  return out;
}

/** Copies a rectangle of `src` into `dst` at `dx,dy` (pixels replaced, transparent ones too). */
export function copyRect(
  src: Rgba,
  [sx, sy, w, h]: [number, number, number, number],
  dst: Rgba,
  dx: number,
  dy: number,
): void {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) set(dst, dx + x, dy + y, get(src, sx + x, sy + y));
}

/** Draws `src` over `dst` at `dx,dy` with alpha blending ("over"), scaled by a whole `scale`. */
export function drawOver(src: Rgba, dst: Rgba, dx: number, dy: number, scale = 1): void {
  for (let y = 0; y < src.h * scale; y++) {
    for (let x = 0; x < src.w * scale; x++) {
      const s = get(src, Math.floor(x / scale), Math.floor(y / scale));
      if (s[3] === 0) continue;
      const tx = dx + x, ty = dy + y;
      if (s[3] === 255) {
        set(dst, tx, ty, s);
        continue;
      }
      const d = get(dst, tx, ty), sa = s[3] / 255, da = d[3] / 255, oa = sa + da * (1 - sa);
      const mix = (i: number) => Math.round((s[i] * sa + d[i] * da * (1 - sa)) / oa);
      set(dst, tx, ty, [mix(0), mix(1), mix(2), Math.round(oa * 255)]);
    }
  }
}

export function fillRect(img: Rgba, x: number, y: number, w: number, h: number, c: Color): void {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(img, x + i, y + j, c);
}

/** A two-grey checkerboard of `size`-pixel squares, for showing transparency. */
export function checker(img: Rgba, x: number, y: number, w: number, h: number, size: number): void {
  const light: Color = [204, 204, 204, 255], dark: Color = [153, 153, 153, 255];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      set(img, x + i, y + j, (Math.floor(i / size) + Math.floor(j / size)) % 2 ? dark : light);
    }
  }
}

/** Parses `#rrggbb` or `#rrggbbaa`; null when it isn't one. */
export function parseColor(s: string): Color | null {
  const m = s.match(/^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) : 255];
}
