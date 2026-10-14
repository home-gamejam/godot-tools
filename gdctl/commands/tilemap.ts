// `tilemap info|dump|solid|cell|set|erase|paint` — read and edit a TileMapLayer through the
// editor bridge (addons/agent_bridge/commands/tilemap.gd). Godot reads the cells via the
// TileMapLayer API and runs its own terrain solver; this side parses arguments and renders
// the ASCII views.

import { callBridge, resPath } from "../bridge.ts";
import type { Command, Invocation } from "../cli.ts";
import { CommandError, printJson, printOk, UsageError } from "../output.ts";

export type Rect = [number, number, number, number];
export type Cell = [number, number];

export interface CellInfo {
  cell: Cell;
  source: number;
  atlas: Cell;
  alt: number;
  px: [number, number];
  solid: "full" | "partial" | "none";
  terrain: string;
  /** Corner peering bits TL, TR, BL, BR (-1 = none). */
  corners: number[];
}

/** Splits `<scene>:<node path>` (the scene part ends in .tscn / .scn). */
export function parseLayer(spec: string, usage?: string): { scene: string; node: string } {
  const m = spec.match(/^(.+?\.t?scn):(.+)$/);
  if (!m) throw new UsageError(`bad layer "${spec}" (expected <scene>:<node path>, e.g. level1.tscn:TileMapLayer)`, usage);
  return { scene: resPath(m[1]), node: m[2] };
}

function ints(spec: string, n: number, what: string, usage?: string): number[] {
  const parts = spec.split(",").map((s) => s.trim());
  if (parts.length !== n || parts.some((p) => !/^-?\d+$/.test(p))) {
    throw new UsageError(`bad ${what} "${spec}"`, usage);
  }
  return parts.map(Number);
}

export function parseCell(spec: string, usage?: string): Cell {
  return ints(spec, 2, "cell (expected x,y)", usage) as Cell;
}

export function parseRect(spec: string, usage?: string): Rect {
  const r = ints(spec, 4, "rect (expected x,y,w,h)", usage) as Rect;
  if (r[2] <= 0 || r[3] <= 0) throw new UsageError(`bad rect "${spec}" (w and h must be > 0)`, usage);
  return r;
}

/** Parses `<source>:<ax>,<ay>[:<alt>]`. */
export function parseTile(spec: string, usage?: string): { source: number; atlas: Cell; alt: number } {
  const m = spec.match(/^(\d+):(-?\d+),(-?\d+)(?::(\d+))?$/);
  if (!m) throw new UsageError(`bad tile "${spec}" (expected <source>:<ax>,<ay>[:<alt>])`, usage);
  return { source: Number(m[1]), atlas: [Number(m[2]), Number(m[3])], alt: Number(m[4] ?? 0) };
}

export const tileKey = (c: { source: number; atlas: Cell; alt: number }) =>
  `${c.source}:${c.atlas[0]},${c.atlas[1]}${c.alt ? `:${c.alt}` : ""}`;

/** Legend characters, in assignment order ('.' is reserved for empty cells). */
const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#+*%@&=$~^!?<>/|";

/** Lays out `rect` as rows of characters; cells outside `chars` are '.'. */
function grid(rect: Rect, chars: Map<string, string>): string[] {
  const [x0, y0, w, h] = rect;
  const rows: string[] = [];
  for (let y = y0; y < y0 + h; y++) {
    let row = "";
    for (let x = x0; x < x0 + w; x++) row += chars.get(`${x},${y}`) ?? ".";
    rows.push(row);
  }
  return rows;
}

const origin = (rect: Rect) => `origin ${rect[0]},${rect[1]} size=${rect[2]}x${rect[3]}`;

/** ASCII `dump`: header, grid, legend (one char per distinct tile, first-seen order). */
export function renderDump(rect: Rect, cells: Pick<CellInfo, "cell" | "source" | "atlas" | "alt">[]): string[] {
  const legend = new Map<string, string>();
  const at = new Map<string, string>();
  for (const c of cells) {
    const key = tileKey(c);
    if (!legend.has(key)) {
      if (legend.size >= CHARS.length) {
        throw new CommandError("too-many-tiles", `more than ${CHARS.length} distinct tiles in the region; use --format cells or a smaller --rect`);
      }
      legend.set(key, CHARS[legend.size]);
    }
    at.set(`${c.cell[0]},${c.cell[1]}`, legend.get(key)!);
  }
  return [origin(rect), ...grid(rect, at), ...[...legend].map(([key, ch]) => `${ch} = ${key}`)];
}

const SOLID_CHAR = { full: "#", partial: "+", none: "." } as const;

/** ASCII `solid`: header, then '#' full / '+' partial / '.' no collision. */
export function renderSolid(rect: Rect, cells: Pick<CellInfo, "cell" | "solid">[]): string[] {
  const at = new Map(cells.map((c) => [`${c.cell[0]},${c.cell[1]}`, SOLID_CHAR[c.solid]]));
  return [origin(rect), ...grid(rect, at)];
}

export const fmtCell = (c: CellInfo) =>
  `cell ${c.cell[0]},${c.cell[1]} source=${c.source} atlas=${c.atlas[0]},${c.atlas[1]} alt=${c.alt} ` +
  `px=${c.px[0]},${c.px[1]} solid=${c.solid} terrain=${c.terrain}`;

const fmtRect = (r: Rect) => r.join(",");

function layerArgs(inv: Invocation): { scene: string; node: string; rect?: Rect } {
  const { scene, node } = parseLayer(inv.positionals[0], inv.command.usage);
  const rect = typeof inv.flags.rect === "string" ? parseRect(inv.flags.rect, inv.command.usage) : undefined;
  return rect ? { scene, node, rect } : { scene, node };
}

function intFlag(inv: Invocation, name: string): number {
  const raw = inv.flags[name];
  if (raw === undefined) throw new UsageError(`--${name} is required`, inv.command.usage);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`--${name} must be a non-negative integer`, inv.command.usage);
  return n;
}

const LAYER = "<scene>:<node>";

export const tilemapCommands: Command[] = [
  {
    path: ["tilemap", "info"],
    usage: `tilemap info ${LAYER}`,
    summary: "cell count, used rect, tile size and tileset of a TileMapLayer",
    positionals: { min: 1, max: 1 },
    async run(inv) {
      const r = (await callBridge(inv.project, "tilemap.info", layerArgs(inv))) as {
        cells: number;
        rect: Rect;
        tile_size: [number, number];
        tileset: string;
      };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { cells: r.cells, rect: fmtRect(r.rect), tile_size: `${r.tile_size[0]}x${r.tile_size[1]}`, tileset: r.tileset });
      return 0;
    },
  },
  {
    path: ["tilemap", "dump"],
    usage: `tilemap dump ${LAYER} [--rect x,y,w,h] [--format ascii|cells]`,
    summary: "placed tiles: ASCII grid + legend (default) or one line per cell",
    positionals: { min: 1, max: 1 },
    flags: { rect: "string", format: "string" },
    async run(inv) {
      const format = (inv.flags.format as string | undefined) ?? "ascii";
      if (format !== "ascii" && format !== "cells") throw new UsageError(`bad --format "${format}" (ascii or cells)`, this.usage);
      const r = (await callBridge(inv.project, "tilemap.dump", layerArgs(inv))) as { rect: Rect; cells: CellInfo[] };
      if (inv.json) return printJson(r), 0;
      const summary = { rect: fmtRect(r.rect), cells: r.cells.length };
      if (format === "cells") {
        printOk(inv, summary, r.cells.map((c) => `cell ${c.cell[0]},${c.cell[1]} source=${c.source} atlas=${c.atlas[0]},${c.atlas[1]} alt=${c.alt}`));
      } else {
        // The region is already bounded (region-too-large), so the grid is never truncated.
        printOk({ ...inv, limit: Infinity }, summary, renderDump(r.rect, r.cells));
      }
      return 0;
    },
  },
  {
    path: ["tilemap", "solid"],
    usage: `tilemap solid ${LAYER} [--rect x,y,w,h]`,
    summary: "what physics sees: '#' cell fully covered by collision, '+' partly, '.' none",
    positionals: { min: 1, max: 1 },
    flags: { rect: "string" },
    async run(inv) {
      const r = (await callBridge(inv.project, "tilemap.solid", layerArgs(inv))) as { rect: Rect; cells: CellInfo[] };
      if (inv.json) return printJson(r), 0;
      const count = (s: string) => r.cells.filter((c) => c.solid === s).length;
      printOk({ ...inv, limit: Infinity }, { rect: fmtRect(r.rect), full: count("full"), partial: count("partial") }, renderSolid(r.rect, r.cells));
      return 0;
    },
  },
  {
    path: ["tilemap", "cell"],
    usage: `tilemap cell ${LAYER} <x>,<y>`,
    summary: "one cell: tile, pixel centre, collision coverage, terrain (empty: source=-1)",
    positionals: { min: 2, max: 2 },
    async run(inv) {
      const cell = parseCell(inv.positionals[1], this.usage);
      const r = (await callBridge(inv.project, "tilemap.cell", { ...layerArgs(inv), cell })) as CellInfo;
      if (inv.json) return printJson(r), 0;
      printOk(inv, {}, [fmtCell(r)]);
      return 0;
    },
  },
  {
    path: ["tilemap", "set"],
    usage: `tilemap set ${LAYER} <x>,<y> <source>:<ax>,<ay>[:<alt>]`,
    summary: "place one tile (no terrain fix-up) and save",
    positionals: { min: 3, max: 3 },
    async run(inv) {
      const cell = parseCell(inv.positionals[1], this.usage);
      const tile = parseTile(inv.positionals[2], this.usage);
      const r = (await callBridge(inv.project, "tilemap.set", { ...layerArgs(inv), cell, ...tile })) as { set: number; cell: CellInfo };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { set: r.set }, [fmtCell(r.cell)]);
      return 0;
    },
  },
  {
    path: ["tilemap", "erase"],
    usage: `tilemap erase ${LAYER} --rect x,y,w,h`,
    summary: "remove every tile in the rect (no terrain fix-up) and save",
    positionals: { min: 1, max: 1 },
    flags: { rect: "string" },
    async run(inv) {
      const args = layerArgs(inv);
      if (!args.rect) throw new UsageError("--rect is required", this.usage);
      const r = (await callBridge(inv.project, "tilemap.erase", args)) as { erased: number };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { erased: r.erased });
      return 0;
    },
  },
  {
    path: ["tilemap", "paint"],
    usage: `tilemap paint ${LAYER} --terrain-set <n> --terrain <n> (--rect x,y,w,h | --cells "x,y;x,y…") [--erase]`,
    summary: "terrain brush (set_cells_terrain_connect): neighbours re-fit; --erase removes the terrain; save",
    positionals: { min: 1, max: 1 },
    flags: { rect: "string", cells: "string", "terrain-set": "string", terrain: "string", erase: "bool" },
    async run(inv) {
      const args: Record<string, unknown> = {
        ...layerArgs(inv),
        terrain_set: intFlag(inv, "terrain-set"),
        terrain: intFlag(inv, "terrain"),
        erase: inv.flags.erase === true,
      };
      const cellsSpec = inv.flags.cells;
      if ((args.rect === undefined) === (cellsSpec === undefined)) {
        throw new UsageError("give exactly one of --rect or --cells", this.usage);
      }
      if (typeof cellsSpec === "string") {
        args.cells = cellsSpec.split(";").filter((s) => s.trim()).map((s) => parseCell(s, this.usage));
      }
      const r = (await callBridge(inv.project, "tilemap.paint", args)) as { painted: number; changed: number };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { painted: r.painted, changed: r.changed });
      return 0;
    },
  },
];
