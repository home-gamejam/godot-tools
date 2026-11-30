// `.tiles` tables (README "Tile tables"): every tile of one TileSet atlas source, parsed
// here into the `TileTable` the bridge writes (`tileset.write`) and reads back
// (`tileset.read`), and the atlas texture composed from the tiles' pictures.

import { polygon, rectangles } from "./commands/tileset.ts";
import { alphaGrid, blank, copyRect, type Rgba } from "./image.ts";
import { readPng } from "./png.ts";
import { parseSprite, type SpriteDoc } from "./sprite_text.ts";
import { at, colOf, filePathFrom, lex, type Line, numbers, point, readText, size, type Token } from "./textfmt.ts";

const CODE = "bad-tiles";

export type DataType = "string" | "int" | "float" | "bool";
export type DataValue = string | number | boolean;

export interface TileAlt {
  id: number;
  /** Every data layer's value, by name. */
  data: Record<string, DataValue>;
  sort: number;
  origin: [number, number];
  /** Per polygon: the physics layer index and flat points from the cell's centre. */
  polygons: { layer: number; points: number[] }[];
}

export interface TileEntry {
  coords: [number, number];
  size: [number, number];
  /** Alternative 0 first, then by id. */
  alternatives: TileAlt[];
}

export interface TileTable {
  tileSize: [number, number];
  /** res:// path of the atlas PNG. */
  texture: string;
  /** collision layer and mask as bitmasks. */
  physics: { name: string; layer: number; mask: number }[];
  data: { name: string; type: DataType }[];
  tiles: TileEntry[];
}

const TYPES: DataType[] = ["string", "int", "float", "bool"];
const RESERVED = ["size", "sort", "origin"];

export function typeDefault(t: DataType): DataValue {
  return t === "string" ? "" : t === "bool" ? false : 0;
}

function err(l: Line | { file: string; line: number }, col: number, msg: string) {
  return at(CODE, l, col, msg);
}

/** `1,3` → bits 0 and 2; `0` → none. */
function layerBits(l: Line, t: Token, value: string): number {
  if (value === "0") return 0;
  let bits = 0;
  for (const part of value.split(",")) {
    const n = Number(part);
    if (!/^\d+$/.test(part) || n < 1 || n > 32) {
      throw err(l, t.col, `expected layer numbers 1-32 (comma-separated) or 0, got "${value}"`);
    }
    bits |= 1 << (n - 1);
  }
  return bits >>> 0;
}

function dataValue(l: Line, t: Token, type: DataType, value: string, key: string): DataValue {
  switch (type) {
    case "string":
      return value;
    case "bool":
      if (value !== "true" && value !== "false") throw err(l, t.col, `${key} is a bool: true or false, got "${value}"`);
      return value === "true";
    case "int":
      if (!/^-?\d+$/.test(value)) throw err(l, t.col, `${key} is an int, got "${value}"`);
      return Number(value);
    case "float":
      if (!/^-?\d+(\.\d+)?$/.test(value)) throw err(l, t.col, `${key} is a float, got "${value}"`);
      return Number(value);
  }
}

interface Pending {
  tile: TileEntry;
  line: Line;
  image?: { line: Line; tok: Token; kind: "sprite" | "png"; path: string; ref: Token };
  /** Collide lines per alternative id. */
  collides: Map<number, Line[]>;
}

/**
 * Parses a `.tiles` file. `project` is the project's absolute path: the texture must be in
 * it. Returns the table and the composed texture (null when no tile has an image).
 */
export async function parseTiles(file: string, project: string): Promise<{ table: TileTable; texture: Rgba | null }> {
  const lines = lex(CODE, file, await readText(file));
  if (!lines.length || lines[0].tokens[0].text !== "tileset") {
    throw err(lines[0] ?? { file, line: 1 }, lines[0] ? colOf(lines[0]) : 1, "the first statement must be: tileset WxH");
  }
  const first = lines[0];
  if (first.tokens.length !== 2) throw err(first, colOf(first, first.tokens[2] ?? first.tokens[0]), "expected: tileset WxH");
  if (first.children.length) throw err(first.children[0], first.children[0].indent + 1, "tileset takes no block");
  const tileSize = size(CODE, first, first.tokens[1], "tile size");
  const [tw, th] = tileSize;

  let texture: { abs: string; res: string } | null = null;
  const physics: TileTable["physics"] = [];
  const data: TileTable["data"] = [];
  const pending: Pending[] = [];
  const occupied = new Map<string, string>();

  const props = (l: Line, toks: Token[], alt: boolean) => {
    const out: { data: Record<string, DataValue>; size?: [number, number]; sort?: number; origin?: [number, number] } = { data: {} };
    for (const t of toks) {
      const eq = t.text.indexOf("=");
      if (eq <= 0) throw err(l, t.col, `expected key=value, got "${t.text}"`);
      const key = t.text.slice(0, eq), value = t.text.slice(eq + 1);
      const vt = { text: value, col: t.col + eq + 1 };
      if (key === "size") {
        if (alt) throw err(l, t.col, "an alternative has its tile's size");
        out.size = size(CODE, l, vt, "size");
      } else if (key === "sort") {
        if (!/^-?\d+$/.test(value)) throw err(l, vt.col, `sort is a whole number, got "${value}"`);
        out.sort = Number(value);
      } else if (key === "origin") out.origin = point(CODE, l, vt, "origin");
      else {
        const layer = data.find((d) => d.name === key);
        if (!layer) throw err(l, t.col, `no data layer "${key}" (declare it with: data ${key} <type>)`);
        if (key in out.data) throw err(l, t.col, `${key} is given twice`);
        out.data[key] = dataValue(l, vt, layer.type, value, key);
      }
    }
    return out;
  };

  for (const l of lines.slice(1)) {
    const [kw, ...args] = l.tokens;
    const noBlock = () => {
      if (l.children.length) throw err(l.children[0], l.children[0].indent + 1, `${kw.text} takes no block`);
    };
    switch (kw.text) {
      case "tileset":
        throw err(l, kw.col, "only one tileset statement, first");
      case "texture": {
        noBlock();
        if (args.length !== 1) throw err(l, colOf(l, args[1] ?? kw), "expected: texture <png>");
        if (texture) throw err(l, kw.col, "only one texture");
        const abs = filePathFrom(file, args[0].text, project);
        const real = await Deno.realPath(abs.slice(0, abs.lastIndexOf("/")) || "/").catch(() => null);
        const projectReal = await Deno.realPath(project).catch(() => project);
        const full = real ? `${real}/${abs.slice(abs.lastIndexOf("/") + 1)}` : abs;
        if (!project || !full.startsWith(`${projectReal}/`)) throw err(l, args[0].col, "the texture must be inside the project");
        texture = { abs: full, res: `res://${full.slice(projectReal.length + 1)}` };
        break;
      }
      case "physics": {
        noBlock();
        const name = args[0];
        if (!name || name.text.includes("=")) throw err(l, colOf(l, name ?? kw), "expected: physics <name> layer=<n,...> [mask=<n,...>]");
        if (physics.some((p) => p.name === name.text)) throw err(l, name.col, `physics layer "${name.text}" is declared twice`);
        let layer: number | null = null, mask = 0;
        for (const t of args.slice(1)) {
          const m = t.text.match(/^(layer|mask)=(.*)$/);
          if (!m) throw err(l, t.col, `expected layer=... or mask=..., got "${t.text}"`);
          const bits = layerBits(l, { text: m[2], col: t.col + m[1].length + 1 }, m[2]);
          if (m[1] === "layer") layer = bits;
          else mask = bits;
        }
        if (layer === null) throw err(l, name.col, "a physics layer needs layer=<n,...>");
        physics.push({ name: name.text, layer, mask });
        break;
      }
      case "data": {
        noBlock();
        if (args.length !== 2) throw err(l, colOf(l, args[2] ?? kw), "expected: data <name> string|int|float|bool");
        const [name, type] = args;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.text)) throw err(l, name.col, `bad data layer name "${name.text}"`);
        if (RESERVED.includes(name.text)) throw err(l, name.col, `"${name.text}" is reserved (size, sort, origin)`);
        if (data.some((d) => d.name === name.text)) throw err(l, name.col, `data layer "${name.text}" is declared twice`);
        if (!TYPES.includes(type.text as DataType)) throw err(l, type.col, `expected string, int, float or bool, got "${type.text}"`);
        data.push({ name: name.text, type: type.text as DataType });
        break;
      }
      case "tile": {
        if (!args.length) throw err(l, kw.col, "expected: tile X,Y [key=value ...]");
        const coords = point(CODE, l, args[0], "atlas cell");
        if (coords[0] < 0 || coords[1] < 0) throw err(l, args[0].col, "atlas cells are 0 or more");
        const p = props(l, args.slice(1), false);
        const sz = p.size ?? [1, 1];
        for (let y = 0; y < sz[1]; y++) {
          for (let x = 0; x < sz[0]; x++) {
            const k = `${coords[0] + x},${coords[1] + y}`;
            const other = occupied.get(k);
            if (other) throw err(l, args[0].col, `cell ${k} is already tile ${other}'s`);
            occupied.set(k, `${coords[0]},${coords[1]}`);
          }
        }
        const base: TileAlt = {
          id: 0,
          data: Object.fromEntries(data.map((d) => [d.name, p.data[d.name] ?? typeDefault(d.type)])),
          sort: p.sort ?? 0,
          origin: p.origin ?? [0, 0],
          polygons: [],
        };
        const pend: Pending = { tile: { coords, size: sz, alternatives: [base] }, line: l, collides: new Map([[0, []]]) };
        for (const c of l.children) {
          const [ck, ...cargs] = c.tokens;
          if (ck.text === "image") {
            if (c.children.length) throw err(c.children[0], c.children[0].indent + 1, "image takes no block");
            if (pend.image) throw err(c, ck.col, "a tile has one image");
            if (cargs.length !== 2) throw err(c, colOf(c, cargs[2] ?? ck), "expected: image <file.sprite> <frame> | image <file.png> X,Y");
            const path = filePathFrom(file, cargs[0].text, project);
            const kind = cargs[0].text.endsWith(".sprite") ? "sprite" : cargs[0].text.endsWith(".png") ? "png" : null;
            if (!kind) throw err(c, cargs[0].col, "an image is a .sprite frame or a .png");
            pend.image = { line: c, tok: cargs[0], kind, path, ref: cargs[1] };
          } else if (ck.text === "collide") {
            if (c.children.length) throw err(c.children[0], c.children[0].indent + 1, "collide takes no block");
            pend.collides.get(0)!.push(c);
          } else if (ck.text === "alt") {
            if (!cargs.length || !/^\d+$/.test(cargs[0].text) || Number(cargs[0].text) < 1) {
              throw err(c, colOf(c, cargs[0] ?? ck), "expected: alt <N> [key=value ...] (N is 1 or more)");
            }
            const id = Number(cargs[0].text);
            if (pend.collides.has(id)) throw err(c, cargs[0].col, `alternative ${id} is defined twice`);
            const ap = props(c, cargs.slice(1), true);
            pend.tile.alternatives.push({
              id,
              data: { ...base.data, ...ap.data },
              sort: ap.sort ?? base.sort,
              origin: ap.origin ?? base.origin,
              polygons: [],
            });
            for (const cc of c.children) {
              if (cc.tokens[0].text !== "collide") throw err(cc, cc.tokens[0].col, "an alternative's block holds collide lines only");
              if (cc.children.length) throw err(cc.children[0], cc.children[0].indent + 1, "collide takes no block");
            }
            pend.collides.set(id, c.children);
          } else throw err(c, ck.col, `unknown line "${ck.text}" in a tile (image, collide, alt)`);
        }
        pend.tile.alternatives.sort((a, b) => a.id - b.id);
        pending.push(pend);
        break;
      }
      default:
        throw err(l, kw.col, `unknown statement "${kw.text}" (tileset, texture, physics, data, tile)`);
    }
  }
  if (!texture) throw err(first, 1, "a table needs: texture <png>");

  // Pictures: each tile's image, `size × tile size`.
  const sprites = new Map<string, SpriteDoc>();
  const pictures = new Map<Pending, Rgba>();
  for (const p of pending) {
    const im = p.image;
    if (!im) continue;
    const [pw, ph] = [p.tile.size[0] * tw, p.tile.size[1] * th];
    let pic: Rgba;
    if (im.kind === "sprite") {
      if (!sprites.has(im.path)) sprites.set(im.path, await parseSprite(im.path, project));
      const doc = sprites.get(im.path)!;
      const f = doc.frames.find((x) => x.name === im.ref.text);
      if (!f) throw err(im.line, im.ref.col, `${im.tok.text} has no frame "${im.ref.text}"`);
      pic = f.img;
    } else {
      const src = await readPng(im.path);
      const [x, y] = point(CODE, im.line, im.ref);
      if (x < 0 || y < 0 || x + pw > src.w || y + ph > src.h) {
        throw err(im.line, im.ref.col, `the ${pw}x${ph} rect at ${x},${y} doesn't fit the ${src.w}x${src.h} image`);
      }
      pic = blank(pw, ph);
      copyRect(src, [x, y, pw, ph], pic, 0, 0);
    }
    if (pic.w !== pw || pic.h !== ph) throw err(im.line, im.ref.col, `the picture is ${pic.w}x${pic.h}, the tile needs ${pw}x${ph}`);
    pictures.set(p, pic);
  }
  let composed: Rgba | null = null;
  if (pictures.size) {
    const cols = Math.max(...pending.map((p) => p.tile.coords[0] + p.tile.size[0]));
    const rows = Math.max(...pending.map((p) => p.tile.coords[1] + p.tile.size[1]));
    composed = blank(cols * tw, rows * th);
    for (const [p, pic] of pictures) copyRect(pic, [0, 0, pic.w, pic.h], composed, p.tile.coords[0] * tw, p.tile.coords[1] * th);
  }

  // Collision, now that pictures (for `alpha`) are known.
  let fileTexture: Rgba | null = null;
  const pictureOf = async (p: Pending, l: Line, t: Token): Promise<Rgba> => {
    const hit = pictures.get(p);
    if (hit) return hit;
    const tex = composed ?? (fileTexture ??= await readPng(texture!.abs).catch(() => {
      throw err(l, t.col, `alpha needs the tile's picture: no image line, and the texture ${texture!.res} can't be read`);
    }));
    const [pw, ph] = [p.tile.size[0] * tw, p.tile.size[1] * th];
    const pic = blank(pw, ph);
    copyRect(tex, [p.tile.coords[0] * tw, p.tile.coords[1] * th, pw, ph], pic, 0, 0);
    return pic;
  };
  for (const p of pending) {
    for (const alt of p.tile.alternatives) {
      for (const c of p.collides.get(alt.id) ?? []) {
        const [, lt, form, shape, extra] = c.tokens;
        if (!lt) throw err(c, c.tokens[0].col, "expected: collide <layer> [rect x0,y0,x1,y1 | poly x,y,... | alpha]");
        const layer = physics.findIndex((x) => x.name === lt.text);
        if (layer < 0) throw err(c, lt.col, `no physics layer "${lt.text}" (declare it with: physics ${lt.text} layer=<n>)`);
        if (extra) throw err(c, extra.col, "too many values");
        if (!form) {
          alt.polygons.push({ layer, points: [-tw / 2, -th / 2, tw / 2, -th / 2, tw / 2, th / 2, -tw / 2, th / 2] });
        } else if (form.text === "rect") {
          if (!shape) throw err(c, form.col, "expected: rect x0,y0,x1,y1");
          const r = numbers(CODE, c, shape, "rect", 4);
          if (r.length !== 4 || r[0] >= r[2] || r[1] >= r[3]) throw err(c, shape.col, "a rect is x0,y0,x1,y1 with x0 < x1 and y0 < y1");
          alt.polygons.push({ layer, points: [r[0], r[1], r[2], r[1], r[2], r[3], r[0], r[3]] });
        } else if (form.text === "poly") {
          if (!shape) throw err(c, form.col, "expected: poly x,y,x,y,x,y[,...]");
          const pts = numbers(CODE, c, shape, "poly", 6);
          if (pts.length % 2) throw err(c, shape.col, "a polygon needs x,y pairs");
          alt.polygons.push({ layer, points: pts });
        } else if (form.text === "alpha") {
          if (shape) throw err(c, shape.col, "alpha takes no values");
          const pic = await pictureOf(p, c, form);
          // Picture pixel → cell-centred coordinates: the picture's centre sits at -origin.
          for (const r of rectangles(alphaGrid(pic))) {
            const pts = polygon(r, pic.w, pic.h);
            alt.polygons.push({ layer, points: pts.map((v, i) => v - alt.origin[i % 2]) });
          }
        } else throw err(c, form.col, `expected rect, poly or alpha, got "${form.text}"`);
      }
      // Godot keeps polygons per physics layer: order them that way (stable within a layer).
      alt.polygons.sort((a, b) => a.layer - b.layer);
    }
  }

  return {
    table: { tileSize, texture: texture.res, physics, data, tiles: pending.map((p) => p.tile) },
    texture: composed,
  };
}

/** One line per difference between the table and a TileSet as read back (`tileset.read`). */
export function tableDiff(want: TileTable, have: TileTable): string[] {
  const out: string[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  const same = (a: unknown, b: unknown) => typeof a === "number" && typeof b === "number" ? near(a, b) : a === b;
  const pt = (p: number[]) => p.join(",");
  if (pt(want.tileSize) !== pt(have.tileSize)) out.push(`tile_size=${have.tileSize.join("x")} expected=${want.tileSize.join("x")}`);
  if (want.texture !== have.texture) out.push(`texture=${have.texture || "none"} expected=${want.texture}`);
  for (let i = 0; i < Math.max(want.physics.length, have.physics.length); i++) {
    const w = want.physics[i], h = have.physics[i];
    if (!h) out.push(`physics ${i} missing`);
    else if (!w) out.push(`physics ${i} extra`);
    else {
      if (w.layer !== h.layer) out.push(`physics ${i} layer=${h.layer} expected=${w.layer}`);
      if (w.mask !== h.mask) out.push(`physics ${i} mask=${h.mask} expected=${w.mask}`);
    }
  }
  for (let i = 0; i < Math.max(want.data.length, have.data.length); i++) {
    const w = want.data[i], h = have.data[i];
    if (!h) out.push(`data ${i} missing`);
    else if (!w) out.push(`data ${i} extra`);
    else if (w.name !== h.name || w.type !== h.type) out.push(`data ${i} ${h.name}:${h.type} expected=${w.name}:${w.type}`);
  }
  const key = (t: TileEntry) => `${t.coords[0]}:${t.coords[1]}`;
  const haveTiles = new Map(have.tiles.map((t) => [key(t), t]));
  const wantKeys = new Set(want.tiles.map(key));
  for (const t of want.tiles) {
    const k = key(t), h = haveTiles.get(k);
    if (!h) {
      out.push(`tile ${k} missing`);
      continue;
    }
    if (pt(t.size) !== pt(h.size)) out.push(`tile ${k} size=${h.size.join("x")} expected=${t.size.join("x")}`);
    const haveAlts = new Map(h.alternatives.map((a) => [a.id, a]));
    for (const a of t.alternatives) {
      const ha = haveAlts.get(a.id);
      const p = `tile ${k} alt ${a.id}`;
      if (!ha) {
        out.push(`${p} missing`);
        continue;
      }
      for (const [name, v] of Object.entries(a.data)) {
        if (!same(v, ha.data[name])) out.push(`${p} data ${name}=${JSON.stringify(ha.data[name])} expected=${JSON.stringify(v)}`);
      }
      if (a.sort !== ha.sort) out.push(`${p} sort=${ha.sort} expected=${a.sort}`);
      if (pt(a.origin) !== pt(ha.origin)) out.push(`${p} origin=${pt(ha.origin)} expected=${pt(a.origin)}`);
      const polys = (x: TileAlt) => x.polygons;
      const pw = polys(a), ph = polys(ha);
      if (pw.length !== ph.length || pw.some((q, i) => q.layer !== ph[i].layer || q.points.length !== ph[i].points.length || q.points.some((v, j) => !near(v, ph[i].points[j])))) {
        out.push(`${p} polygons differ (${ph.length}, expected ${pw.length})`);
      }
    }
    for (const ha of h.alternatives) if (!t.alternatives.some((a) => a.id === ha.id)) out.push(`tile ${k} alt ${ha.id} extra`);
  }
  for (const t of have.tiles) if (!wantKeys.has(key(t))) out.push(`tile ${key(t)} extra`);
  return out;
}
