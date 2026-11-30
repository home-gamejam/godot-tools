// `image compare|alpha` — PNG comparison and alpha grids (image.ts), with no Godot and no
// project needed: relative paths resolve against the cwd.

import type { Command } from "../cli.ts";
import { alphaGrid, compare, diffImage } from "../image.ts";
import { printJson, printOk, UsageError } from "../output.ts";
import { readPng, writePng } from "../png.ts";

/** Parses `x,y,w,h` (non-negative integers, w and h > 0). */
export function parseRect(spec: string, usage?: string): [number, number, number, number] {
  const m = spec.match(/^(\d+),(\d+),(\d+),(\d+)$/);
  if (!m || Number(m[3]) === 0 || Number(m[4]) === 0) {
    throw new UsageError(`bad rect "${spec}" (expected x,y,w,h)`, usage);
  }
  return m.slice(1).map(Number) as [number, number, number, number];
}

export const imageCommands: Command[] = [
  {
    path: ["image", "compare"],
    usage: "image compare <a.png> <b.png> [--out <diff.png>]",
    summary: "compare two PNGs pixel by pixel (fully transparent pixels are equal whatever their RGB); exit 1 when they differ; --out writes a picture of the differences",
    positionals: { min: 2, max: 2 },
    flags: { out: "string" },
    projectOptional: true,
    async run(inv) {
      const [a, b] = await Promise.all(inv.positionals.map(readPng));
      const r = compare(a, b);
      const out = inv.flags.out as string | undefined;
      if (out) await writePng(out, diffImage(a, b));
      if (inv.json) return printJson(r), r.identical ? 0 : 1;
      const bb = r.bbox;
      printOk(inv, {
        identical: r.identical,
        size_equal: r.sizeEqual,
        a: `${r.a.w}x${r.a.h}`,
        b: `${r.b.w}x${r.b.h}`,
        changed: r.changed,
        ...(bb ? { bbox: `${bb.x},${bb.y},${bb.w},${bb.h}` } : {}),
        ...(out ? { out } : {}),
      });
      return r.identical ? 0 : 1;
    },
  },
  {
    path: ["image", "alpha"],
    usage: "image alpha <png> [--rect <x>,<y>,<w>,<h>]",
    summary: "the alpha grid: one line a row, # alpha 255, + partial, . transparent",
    positionals: { min: 1, max: 1 },
    flags: { rect: "string" },
    projectOptional: true,
    async run(inv) {
      const img = await readPng(inv.positionals[0]);
      const rect = typeof inv.flags.rect === "string" ? parseRect(inv.flags.rect, inv.command.usage) : undefined;
      const g = alphaGrid(img, rect);
      if (inv.json) return printJson(g), 0;
      // The grid is the answer, so it is never cut by --limit.
      printOk({ ...inv, limit: Infinity }, { w: g.w, h: g.h }, g.rows);
      return 0;
    },
  },
];
