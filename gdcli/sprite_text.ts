// `.sprite` files (README "Sprite files"): a palette, frames as character grids, frames
// built from other frames (shift, patch, mirror, swap), and animations. Parsed and rendered
// here; `sprite build` turns the result into a sheet PNG and SpriteFrames.

import type { AnimSpec } from "./commands/sprite.ts";
import { blank, clone, type Color, copyRect, get, parseColor, type Rgba, set, TRANSPARENT } from "./image.ts";
import { readPng } from "./png.ts";
import { at, colOf, filePathFrom, lex, type Line, NAME, point, readText, size, type Token } from "./textfmt.ts";

const CODE = "bad-sprite";

export interface SpriteAnim extends AnimSpec {
  fps: number;
  /** The frames' names, in order (with repeats). */
  frameNames: string[];
  /** Each frame's relative duration (`*N`, default 1). */
  durations: number[];
}

export interface SpriteDoc {
  file: string;
  w: number;
  h: number;
  /** Every frame, in file order: the sheet's order. */
  frames: { name: string; img: Rgba }[];
  animations: SpriteAnim[];
  palette: Map<string, Color>;
}

/** A palette character: printable ASCII except space, `.`, `_` and `#`. */
export function paletteChar(c: string): boolean {
  if (c.length !== 1) return false;
  const n = c.charCodeAt(0);
  return n > 32 && n < 127 && !".#_".includes(c);
}

function err(l: Line, col: number, msg: string) {
  return at(CODE, l, col, msg);
}

function want(l: Line, n: number, usage: string): void {
  if (l.tokens.length !== n) {
    const t = l.tokens[Math.min(n, l.tokens.length - 1)];
    throw err(l, colOf(l, t), `expected: ${usage}`);
  }
}

function noBlock(l: Line, what: string): void {
  if (l.children.length) throw err(l.children[0], l.children[0].indent + 1, `${what} takes no block`);
}

/** Reads `<char> <colour>` lines into `into`. */
function paletteLines(lines: Line[], into: Map<string, Color>): void {
  for (const l of lines) {
    noBlock(l, "a palette entry");
    if (l.tokens.length !== 2) throw err(l, colOf(l, l.tokens[2] ?? l.tokens[0]), "expected: <char> <#rrggbb[aa]>");
    const [c, v] = l.tokens;
    if (!paletteChar(c.text)) {
      throw err(l, c.col, `"${c.text}" can't be a palette character (one printable character, not space . _ #)`);
    }
    const color = parseColor(v.text);
    if (!color) throw err(l, v.col, `expected #rrggbb or #rrggbbaa, got "${v.text}"`);
    into.set(c.text, color);
  }
}

async function loadPalette(file: string, into: Map<string, Color>): Promise<void> {
  const lines = lex(CODE, file, await readText(file));
  for (const l of lines) if (l.indent !== 0) throw err(l, l.indent + 1, "palette files have no blocks");
  paletteLines(lines, into);
}

interface FrameDef {
  line: Line;
  name: string;
  kind: "grid" | "image" | "from";
  at?: [number, number];
  image?: { path: string; at: [number, number]; token: Token };
  from?: Token;
}

/** Draws a grid's rows onto `img` at `origin`. In a patch, `.` leaves a pixel and `_` clears it. */
function drawGrid(
  rows: Line[],
  img: Rgba,
  origin: [number, number],
  palette: Map<string, Color>,
  patch: boolean,
): void {
  const [ox, oy] = origin;
  rows.forEach((r, j) => {
    if (r.children.length) throw err(r.children[0], r.children[0].indent + 1, "grid rows all have the same indentation");
    if (r.tokens.length !== 1) throw err(r, r.tokens[1].col, "grid rows can't contain spaces");
    const text = r.rest;
    const y = oy + j;
    if (y < 0 || y >= img.h) throw err(r, r.indent + 1, `grid is ${rows.length} rows tall, at most ${Math.max(0, img.h - oy)} fit`);
    if (ox + text.length > img.w || ox < 0) {
      throw err(r, r.indent + 1 + Math.max(0, img.w - ox), `row is ${text.length} wide, at most ${Math.max(0, img.w - ox)} fit`);
    }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === ".") {
        if (!patch) set(img, ox + i, y, TRANSPARENT);
        continue;
      }
      if (ch === "_") {
        set(img, ox + i, y, TRANSPARENT);
        continue;
      }
      const c = palette.get(ch);
      if (!c) throw err(r, r.indent + 1 + i, `"${ch}" is not in the palette`);
      set(img, ox + i, y, c);
    }
  });
}

function applyOp(op: Line, img: Rgba, palette: Map<string, Color>): Rgba {
  const t = op.tokens;
  const name = t[0].text;
  const inside = (x: number, y: number, w: number, h: number) => x >= 0 && y >= 0 && x + w <= img.w && y + h <= img.h;
  switch (name) {
    case "shift": {
      if (t.length !== 5 || t[3].text !== "by") throw err(op, colOf(op, t[Math.min(t.length - 1, 4)]), "expected: shift X,Y WxH by DX,DY");
      noBlock(op, "shift");
      const [x, y] = point(CODE, op, t[1]);
      const [w, h] = size(CODE, op, t[2]);
      const [dx, dy] = point(CODE, op, t[4], "offset");
      if (!inside(x, y, w, h)) throw err(op, t[1].col, `rect ${x},${y} ${w}x${h} is outside the ${img.w}x${img.h} frame`);
      const out = clone(img);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(out, x + i, y + j, TRANSPARENT);
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const c = get(img, x + i, y + j);
          if (c[3]) set(out, x + i + dx, y + j + dy, c); // transparent pixels leave what's under them
        }
      }
      return out;
    }
    case "patch": {
      let origin: [number, number] = [0, 0];
      if (t.length === 3 && t[1].text === "at") origin = point(CODE, op, t[2]);
      else if (t.length !== 1) throw err(op, t[1].col, "expected: patch [at X,Y]");
      if (!op.children.length) throw err(op, t[0].col, "patch needs a grid block under it");
      const out = clone(img);
      drawGrid(op.children, out, origin, palette, true);
      return out;
    }
    case "mirror": {
      if (t.length !== 2 || !["x", "y"].includes(t[1].text)) throw err(op, colOf(op, t[1]), "expected: mirror x|y");
      noBlock(op, "mirror");
      const out = blank(img.w, img.h);
      for (let y = 0; y < img.h; y++) {
        for (let x = 0; x < img.w; x++) {
          set(out, x, y, t[1].text === "x" ? get(img, img.w - 1 - x, y) : get(img, x, img.h - 1 - y));
        }
      }
      return out;
    }
    case "swap": {
      if (t.length < 2) throw err(op, t[0].col, "expected: swap a=b [c=d ...]");
      noBlock(op, "swap");
      const pairs = t.slice(1).map((p) => {
        const m = p.text.match(/^(.)=(.)$/);
        if (!m) throw err(op, p.col, `expected <char>=<char>, got "${p.text}"`);
        for (const [k, c] of [[0, m[1]], [2, m[2]]] as const) {
          if (!palette.has(c)) throw err(op, p.col + k, `"${c}" is not in the palette`);
        }
        return [palette.get(m[1])!, palette.get(m[2])!] as const;
      });
      const out = clone(img);
      for (let y = 0; y < img.h; y++) {
        for (let x = 0; x < img.w; x++) {
          const c = get(img, x, y);
          const hit = pairs.find(([from]) => from.every((v, i) => v === c[i]));
          if (hit) set(out, x, y, hit[1]);
        }
      }
      return out;
    }
  }
  throw err(op, t[0].col, `unknown op "${name}" (shift, patch, mirror, swap)`);
}

/** Parses and renders a `.sprite` file. `project` resolves `res://` paths ("" outside a project). */
export async function parseSprite(file: string, project = ""): Promise<SpriteDoc> {
  const lines = lex(CODE, file, await readText(file));
  if (!lines.length || lines[0].tokens[0].text !== "sprite") {
    throw err(lines[0] ?? { file, line: 1 } as Line, lines[0] ? colOf(lines[0]) : 1, "the first statement must be: sprite WxH");
  }
  want(lines[0], 2, "sprite WxH");
  noBlock(lines[0], "sprite");
  const [w, h] = size(CODE, lines[0], lines[0].tokens[1], "frame size");

  const palette = new Map<string, Color>();
  const defs = new Map<string, FrameDef>();
  const order: string[] = [];
  const animLines: Line[] = [];
  for (const l of lines.slice(1)) {
    const [kw, ...args] = l.tokens;
    switch (kw.text) {
      case "sprite":
        throw err(l, kw.col, "only one sprite statement, first");
      case "palette":
        if (args.length > 1) throw err(l, args[1].col, "expected: palette [<file>]");
        if (args.length) await loadPalette(filePathFrom(file, args[0].text, project), palette);
        paletteLines(l.children, palette);
        break;
      case "frame": {
        const nameTok = args[0];
        if (!nameTok) throw err(l, kw.col, "expected: frame <name> ...");
        if (!NAME.test(nameTok.text)) throw err(l, nameTok.col, `frame names are [a-z0-9_-]+, got "${nameTok.text}"`);
        if (defs.has(nameTok.text)) throw err(l, nameTok.col, `frame "${nameTok.text}" is defined twice`);
        const def: FrameDef = { line: l, name: nameTok.text, kind: "grid" };
        const mode = args[1]?.text;
        if (mode === "from") {
          if (args.length !== 3) throw err(l, colOf(l, args[3] ?? args[1]), "expected: frame <name> from <frame>");
          def.kind = "from";
          def.from = args[2];
        } else if (mode === "image") {
          if (args.length !== 4) throw err(l, colOf(l, args[4] ?? args[1]), "expected: frame <name> image <png> X,Y");
          noBlock(l, "an image frame");
          def.kind = "image";
          def.image = { path: filePathFrom(file, args[2].text, project), at: point(CODE, l, args[3]), token: args[2] };
        } else if (mode === "at") {
          if (args.length !== 3) throw err(l, colOf(l, args[3] ?? args[1]), "expected: frame <name> at X,Y");
          def.at = point(CODE, l, args[2]);
        } else if (mode !== undefined) {
          throw err(l, args[1].col, `expected at, from or image after the frame's name, got "${mode}"`);
        }
        if (def.kind === "grid" && !l.children.length) throw err(l, kw.col, "a frame needs a grid block, or from / image");
        defs.set(def.name, def);
        order.push(def.name);
        break;
      }
      case "anim":
        animLines.push(l);
        break;
      default:
        throw err(l, kw.col, `unknown statement "${kw.text}" (sprite, palette, frame, anim)`);
    }
  }

  // Render frames, following `from` (any order; cycles refused).
  const done = new Map<string, Rgba>();
  const visiting = new Set<string>();
  const render = async (name: string, ref?: { line: Line; tok: Token }): Promise<Rgba> => {
    const hit = done.get(name);
    if (hit) return hit;
    const def = defs.get(name);
    if (!def) throw err(ref!.line, ref!.tok.col, `no frame named "${name}"`);
    if (visiting.has(name)) throw err(ref!.line, ref!.tok.col, `frame "${name}" is built from itself (a cycle)`);
    visiting.add(name);
    let img: Rgba;
    if (def.kind === "grid") {
      img = blank(w, h);
      drawGrid(def.line.children, img, def.at ?? [0, 0], palette, false);
    } else if (def.kind === "image") {
      const src = await readPng(def.image!.path);
      const [x, y] = def.image!.at;
      if (x < 0 || y < 0 || x + w > src.w || y + h > src.h) {
        throw err(def.line, def.image!.token.col, `the ${w}x${h} rect at ${x},${y} doesn't fit the ${src.w}x${src.h} image`);
      }
      img = blank(w, h);
      copyRect(src, [x, y, w, h], img, 0, 0);
    } else {
      img = await render(def.from!.text, { line: def.line, tok: def.from! });
      for (const op of def.line.children) img = applyOp(op, img, palette);
    }
    visiting.delete(name);
    done.set(name, img);
    return img;
  };
  const frames = [];
  for (const name of order) frames.push({ name, img: await render(name) });
  const index = new Map(order.map((n, i) => [n, i]));

  const animations: SpriteAnim[] = [];
  const animNames = new Set<string>();
  for (const l of animLines) {
    noBlock(l, "anim");
    const t = l.tokens;
    const usage = "anim <name> <fps>fps [once]: <frame>[*N] ...";
    const colon = t.findIndex((x) => x.text.includes(":"));
    if (t.length < 3 || colon < 2) throw err(l, colOf(l, t[1]), `expected: ${usage}`);
    const name = t[1];
    if (!NAME.test(name.text)) throw err(l, name.col, `animation names are [a-z0-9_-]+, got "${name.text}"`);
    if (animNames.has(name.text)) throw err(l, name.col, `animation "${name.text}" is defined twice`);
    animNames.add(name.text);
    // Split the colon off its token: "4fps:" / "once:" / ":" / ":stand".
    const ct = t[colon], k = ct.text.indexOf(":");
    const head = [...t.slice(2, colon), ...(k > 0 ? [{ text: ct.text.slice(0, k), col: ct.col }] : [])];
    const tail = [...(k < ct.text.length - 1 ? [{ text: ct.text.slice(k + 1), col: ct.col + k + 1 }] : []), ...t.slice(colon + 1)];
    const fpsTok = head[0];
    const fm = fpsTok?.text.match(/^(\d+(\.\d+)?)fps$/);
    if (!fm || Number(fm[1]) <= 0) throw err(l, colOf(l, fpsTok ?? ct), `expected <fps>fps (e.g. 8fps), got "${fpsTok?.text ?? ""}"`);
    let loop = true;
    if (head.length === 2 && head[1].text === "once") loop = false;
    else if (head.length > 1) throw err(l, head[1].col, `expected "once" or ":", got "${head[1].text}"`);
    if (!tail.length) throw err(l, ct.col + k, "an animation needs at least one frame after the colon");
    const frameNames: string[] = [], durations: number[] = [];
    for (const ft of tail) {
      const m = ft.text.match(/^([a-z0-9_-]+)(\*(\d+(\.\d+)?))?$/);
      if (!m) throw err(l, ft.col, `expected <frame> or <frame>*N, got "${ft.text}"`);
      if (!index.has(m[1])) throw err(l, ft.col, `no frame named "${m[1]}"`);
      const d = m[3] ? Number(m[3]) : 1;
      if (d <= 0) throw err(l, ft.col + m[1].length + 1, "a duration must be more than 0");
      frameNames.push(m[1]);
      durations.push(d);
    }
    const fps = Number(fm[1]);
    animations.push({
      name: name.text,
      speed: fps,
      loop,
      fps,
      frameNames,
      durations,
      frames: frameNames.map((f, i) => ({ region: [index.get(f)! * w, 0, w, h], duration: durations[i] })),
    });
  }
  return { file, w, h, frames, animations, palette };
}

/** Every frame once, left to right in file order. */
export function sheetOf(doc: SpriteDoc): Rgba {
  const out = blank(Math.max(1, doc.frames.length) * doc.w, doc.h);
  doc.frames.forEach((f, i) => copyRect(f.img, [0, 0, doc.w, doc.h], out, i * doc.w, 0));
  return out;
}
