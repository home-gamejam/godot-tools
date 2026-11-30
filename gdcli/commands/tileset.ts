// `tileset collision|terrain` — tile collision polygons and corner terrain bits derived
// from the atlas texture's alpha; `tileset build` — an atlas source from a `.tiles` table
// (tile_table.ts).
//
// The editor bridge (addon/agent_bridge/commands/tileset.gd) reports the atlas layout and
// writes the results; png.ts / image.ts read the texture's alpha; the geometry is computed here.

import { callBridge, resPath } from "../bridge.ts";
import type { Command, Invocation } from "../cli.ts";
import { type AlphaGrid, alphaGrid, compare } from "../image.ts";
import { CommandError, printJson, printOk, UsageError } from "../output.ts";
import { readPng, writePng } from "../png.ts";
import { parseTiles, tableDiff, type TileTable } from "../tile_table.ts";

type Region = [number, number, number, number];

interface TileInfo {
  coords: [number, number];
  region: Region;
}

interface AtlasInfo {
  source: number;
  texture: string;
  tiles: TileInfo[];
  physics_layers: number;
  terrain_sets: { mode: string; terrains: number }[];
}

/** A pixel rectangle [x0, x1) × [y0, y1). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const solid = (c: string) => c === "#";

/**
 * Rectangles covering exactly the opaque ("#") pixels: maximal row runs, with runs of the
 * same span in consecutive rows merged into one rectangle.
 */
export function rectangles(grid: AlphaGrid): Rect[] {
  const rects: Rect[] = [];
  let open = new Map<string, Rect>();
  for (let y = 0; y < grid.h; y++) {
    const row = grid.rows[y];
    const next = new Map<string, Rect>();
    for (let x = 0; x < grid.w;) {
      if (!solid(row[x])) {
        x++;
        continue;
      }
      let end = x;
      while (end < grid.w && solid(row[end])) end++;
      const key = `${x},${end}`;
      const r = open.get(key);
      if (r) {
        r.y1 = y + 1;
        next.set(key, r);
      } else {
        const fresh = { x0: x, y0: y, x1: end, y1: y + 1 };
        rects.push(fresh);
        next.set(key, fresh);
      }
      x = end;
    }
    open = next;
  }
  return rects;
}

/** Flat tile-local polygon points (centred: a 16 px tile spans -8…8) for a rectangle. */
export function polygon(r: Rect, w: number, h: number): number[] {
  const cx = w / 2, cy = h / 2;
  const [x0, y0, x1, y1] = [r.x0 - cx, r.y0 - cy, r.x1 - cx, r.y1 - cy];
  return [x0, y0, x1, y0, x1, y1, x0, y1];
}

/** Whether each quadrant (TL, TR, BL, BR) is mostly (more than half) opaque. */
export function quadrants(grid: AlphaGrid): [boolean, boolean, boolean, boolean] {
  const hw = Math.floor(grid.w / 2), hh = Math.floor(grid.h / 2);
  const quad = (qx: number, qy: number) => {
    const x0 = qx * hw, y0 = qy * hh, x1 = qx ? grid.w : hw, y1 = qy ? grid.h : hh;
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (solid(grid.rows[y][x])) n++;
    return n * 2 > (x1 - x0) * (y1 - y0);
  };
  return [quad(0, 0), quad(1, 0), quad(0, 1), quad(1, 1)];
}

/** Crops a tile's grid out of the whole texture's grid (pixels outside count as empty). */
export function crop(grid: AlphaGrid, [x, y, w, h]: Region): AlphaGrid {
  const rows: string[] = [];
  for (let j = 0; j < h; j++) {
    const src = grid.rows[y + j] ?? "";
    let row = "";
    for (let i = 0; i < w; i++) row += src[x + i] ?? ".";
    rows.push(row);
  }
  return { w, h, rows };
}

/** Parses `--tiles <x0>:<y0>-<x1>:<y1>` (inclusive atlas coords) into a predicate. */
export function tileRange(spec: string, usage?: string): (c: [number, number]) => boolean {
  const m = spec.match(/^(\d+):(\d+)-(\d+):(\d+)$/);
  if (!m) throw new UsageError(`bad --tiles "${spec}" (expected <x0>:<y0>-<x1>:<y1>)`, usage);
  const [x0, y0, x1, y1] = m.slice(1).map(Number);
  return ([x, y]) => x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
}

function intFlag(inv: Invocation, name: string, fallback: number): number {
  const raw = inv.flags[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`--${name} must be a non-negative integer`, inv.command.usage);
  return n;
}

/** Reads the atlas layout and each tile's alpha grid. */
async function readAtlas(inv: Invocation): Promise<{ tileset: string; info: AtlasInfo; grids: AlphaGrid[] }> {
  const tileset = resPath(inv.positionals[0]);
  const info = (await callBridge(inv.project, "tileset.info", {
    tileset,
    source: intFlag(inv, "source", -1),
  })) as AtlasInfo;
  if (!info.texture.startsWith("res://")) {
    throw new CommandError("no-texture", `atlas source ${info.source} has no texture file`);
  }
  const png = `${inv.project}/${info.texture.slice("res://".length)}`;
  const whole = alphaGrid(await readPng(png));
  return { tileset, info, grids: info.tiles.map((t) => crop(whole, t.region)) };
}

const name = (t: { coords: [number, number] }) => `${t.coords[0]}:${t.coords[1]}`;

const FLAGS = { source: "string" } as const;

export const tilesetCommands: Command[] = [
  {
    path: ["tileset", "collision"],
    usage: "tileset collision <tileset.tres> [--source <id>] [--layer <n>]",
    summary: "replace tile collision polygons with rectangles covering the opaque pixels",
    positionals: { min: 1, max: 1 },
    flags: { ...FLAGS, layer: "string" },
    async run(inv) {
      const layer = intFlag(inv, "layer", 0);
      const { tileset, info, grids } = await readAtlas(inv);
      const tiles = info.tiles.map((t, i) => ({
        coords: t.coords,
        polygons: rectangles(grids[i]).map((r) => polygon(r, t.region[2], t.region[3])),
      }));
      const r = (await callBridge(inv.project, "tileset.collision", {
        tileset,
        source: info.source,
        layer,
        tiles,
      })) as { layer: number; tiles: { coords: [number, number]; polygons: number[][] }[] };
      if (inv.json) return printJson(r), 0;
      const polygons = r.tiles.reduce((n, t) => n + t.polygons.length, 0);
      printOk(inv, { tiles: r.tiles.length, polygons }, r.tiles.map((t) => `tile ${name(t)} polygons=${t.polygons.length}`));
      return 0;
    },
  },
  {
    path: ["tileset", "terrain"],
    usage: "tileset terrain <tileset.tres> [--source <id>] [--terrain-set <n>] [--terrain <n>] [--tiles <x0>:<y0>-<x1>:<y1>]",
    summary: "set corner terrain peering bits from which 8x8 quadrants are mostly opaque (match corners only)",
    positionals: { min: 1, max: 1 },
    flags: { ...FLAGS, "terrain-set": "string", terrain: "string", tiles: "string" },
    async run(inv) {
      const terrainSet = intFlag(inv, "terrain-set", 0);
      const terrain = intFlag(inv, "terrain", 0);
      const { tileset, info, grids } = await readAtlas(inv);
      const set = info.terrain_sets[terrainSet];
      if (set && set.mode !== "match_corners") {
        throw new CommandError("unsupported-terrain-mode", `terrain set ${terrainSet} is ${set.mode}; only match_corners is supported`);
      }
      // --tiles limits the write to one block of the atlas (e.g. one colour variant), so
      // terrain painting does not pick among look-alike variants; other tiles are untouched.
      const inRange = typeof inv.flags.tiles === "string" ? tileRange(inv.flags.tiles, inv.command.usage) : () => true;
      const tiles = info.tiles
        .map((t, i) => ({ coords: t.coords, corners: quadrants(grids[i]) }))
        .filter((t) => inRange(t.coords));
      const r = (await callBridge(inv.project, "tileset.terrain", {
        tileset,
        source: info.source,
        terrain_set: terrainSet,
        terrain,
        tiles,
      })) as { tiles: { coords: [number, number]; corners: boolean[]; terrain: number }[] };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { tiles: r.tiles.length }, r.tiles.map((t) => `tile ${name(t)} corners=${t.corners.map((c) => (c ? 1 : 0)).join("")}`));
      return 0;
    },
  },
  {
    path: ["tileset", "build"],
    usage: "tileset build <table.tiles> --tileset <tileset.tres> [--source <id>] [--check]",
    summary: "make an atlas source exactly the table's tiles (others removed), composing the texture from the tiles' images; --check writes nothing and reports drift (exit 1)",
    positionals: { min: 1, max: 1 },
    flags: { tileset: "string", source: "string", check: "bool" },
    async run(inv) {
      const usage = inv.command.usage;
      const ts = inv.flags.tileset as string | undefined;
      if (!ts) throw new UsageError("--tileset is required", usage);
      const tileset = resPath(ts);
      const file = inv.positionals[0];
      const tablePath = file.startsWith("/") ? file : `${inv.project}/${resPath(file).slice("res://".length)}`;
      const { table, texture } = await parseTiles(tablePath, inv.project);
      const source = intFlag(inv, "source", -1);
      const texAbs = `${inv.project}/${table.texture.slice("res://".length)}`;
      let texChange: ReturnType<typeof compare> | null = null;
      let texMissing = false;
      if (texture) {
        try {
          const c = compare(texture, await readPng(texAbs));
          if (!c.identical) texChange = c;
        } catch (e) {
          if (!(e instanceof CommandError && e.code === "unknown-file")) throw e;
          texMissing = true;
        }
      }
      const textureChanged = texMissing || texChange !== null;

      if (inv.flags.check) {
        const diffs: string[] = [];
        if (texMissing) diffs.push(`texture ${table.texture} missing`);
        else if (texChange) {
          const b = texChange.bbox;
          diffs.push(texChange.sizeEqual
            ? `texture changed=${texChange.changed}${b ? ` bbox=${b.x},${b.y},${b.w},${b.h}` : ""}`
            : `texture size=${texChange.b.w}x${texChange.b.h} expected=${texChange.a.w}x${texChange.a.h}`);
        }
        let have: (TileTable & { source: number }) | null = null;
        try {
          have = (await callBridge(inv.project, "tileset.read", { tileset, source })) as TileTable & { source: number };
        } catch (e) {
          if (!(e instanceof CommandError && e.code === "unknown-resource")) throw e;
          diffs.push(`tileset ${tileset} missing`);
        }
        if (have) diffs.push(...tableDiff(table, have));
        const drift = diffs.length > 0;
        if (inv.json) return printJson({ drift, differences: diffs, expected: table, ...(have ? { actual: have } : {}) }), drift ? 1 : 0;
        printOk(inv, { drift }, diffs);
        return drift ? 1 : 0;
      }

      if (texture && textureChanged) await writePng(texAbs, texture);
      const r = (await callBridge(inv.project, "tileset.write", {
        tileset,
        source,
        table,
        reimport: textureChanged ? [table.texture] : [],
      })) as { source: number; created: boolean; tiles: number; alternatives: number; removed: [number, number][] };
      if (inv.json) return printJson({ ...r, tileset, texture: table.texture, texture_changed: textureChanged }), 0;
      printOk(inv, {
        tileset,
        source: r.source,
        tiles: r.tiles,
        alternatives: r.alternatives,
        removed: r.removed.length,
        texture_changed: textureChanged,
        created: r.created,
      }, r.removed.map(([x, y]) => `removed ${x}:${y}`));
      return 0;
    },
  },
];
