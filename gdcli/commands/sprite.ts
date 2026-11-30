// `sprite build|check|preview` — a sheet PNG and a node's SpriteFrames from a sprite source.
//
// Sources: a `.sprite` file (sprite_text.ts: its frames and `anim`s), or an Aseprite file
// through agentsprite (it exports the horizontal sheet and reports tags and frame
// durations; `animationsFromTags`). The animations are written by the editor bridge
// (addon/agent_bridge/commands/sprite.gd). Animations the source doesn't name are kept.

import * as asp from "../agentsprite.ts";
import { callBridge, resPath } from "../bridge.ts";
import type { Command, Invocation } from "../cli.ts";
import { blank, checker, compare, copyRect, diffImage, drawOver, fillRect } from "../image.ts";
import { CommandError, kv, printJson, printOk, UsageError } from "../output.ts";
import { readPng, type Rgba, writePng } from "../png.ts";
import { parseSprite, sheetOf, type SpriteDoc } from "../sprite_text.ts";

export interface FrameSpec {
  /** Rect2 on the sheet: [x, y, w, h]. */
  region: [number, number, number, number];
  duration: number;
}

export interface AnimSpec {
  name: string;
  speed: number;
  loop: boolean;
  frames: FrameSpec[];
}

interface ActualFrame {
  duration: number;
  texture: string;
  /** A plain (non-atlas) texture's resource path. */
  path?: string;
  atlas?: string;
  region?: [number, number, number, number];
}

interface ActualAnim {
  name: string;
  speed: number;
  loop: boolean;
  frames: ActualFrame[];
}

/** Aseprite frame order for a tag's direction (1-based frame numbers). */
export function tagFrames(tag: asp.Tag): number[] {
  const fwd: number[] = [];
  for (let f = tag.from; f <= tag.to; f++) fwd.push(f);
  const inner = (l: number[]) => l.slice(1, -1).reverse();
  switch (tag.direction) {
    case "forward":
      return fwd;
    case "reverse":
      return [...fwd].reverse();
    case "pingpong":
      return [...fwd, ...inner(fwd)];
    case "pingpong_reverse": {
      const rev = [...fwd].reverse();
      return [...rev, ...inner(rev)];
    }
  }
  throw new CommandError("unsupported-direction", `tag ${tag.name}: unknown direction ${tag.direction}`);
}

/**
 * The SpriteFrames animations for each tag: name lowercased, one sheet region per frame
 * (`(frame-1)*w`), speed = 1000 / min ms, duration = ms / min ms, loop unless repeats > 0.
 */
export function animationsFromTags(
  tags: asp.Tag[],
  timings: asp.FrameTiming[],
  size: { w: number; h: number },
): AnimSpec[] {
  const ms = new Map(timings.map((t) => [t.frame, t.durationMs]));
  return tags.map((tag) => {
    const frames = tagFrames(tag);
    const durations = frames.map((f) => {
      const d = ms.get(f);
      if (d === undefined || d <= 0) throw new CommandError("agentsprite-failed", `tag ${tag.name}: no duration for frame ${f}`);
      return d;
    });
    const min = Math.min(...durations);
    return {
      name: tag.name.toLowerCase(),
      speed: 1000 / min,
      loop: !(tag.repeats > 0),
      frames: frames.map((f, i) => ({
        region: [(f - 1) * size.w, 0, size.w, size.h] as [number, number, number, number],
        duration: durations[i] / min,
      })),
    };
  });
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
const num = (n: number) => String(Math.round(n * 1e4) / 1e4);
const rect = (r?: number[]) => (r ? `Rect2(${r.join(", ")})` : "none");

/** One line per difference between the expected animations and the SpriteFrames. */
export function animationDiff(expected: AnimSpec[], actual: ActualAnim[], sheet: string): string[] {
  const byName = new Map(actual.map((a) => [a.name, a]));
  const out: string[] = [];
  for (const e of expected) {
    const a = byName.get(e.name);
    const p = `anim ${e.name}`;
    if (!a) {
      out.push(`${p} missing`);
      continue;
    }
    if (!near(a.speed, e.speed)) out.push(`${p} speed=${num(a.speed)} expected=${num(e.speed)}`);
    if (a.loop !== e.loop) out.push(`${p} loop=${a.loop} expected=${e.loop}`);
    if (a.frames.length !== e.frames.length) {
      out.push(`${p} frames=${a.frames.length} expected=${e.frames.length}`);
    }
    const n = Math.min(a.frames.length, e.frames.length);
    for (let i = 0; i < n; i++) {
      const af = a.frames[i], ef = e.frames[i];
      if (af.atlas === undefined) {
        out.push(`${p} frame=${i} texture=${af.texture} expected=AtlasTexture`);
        continue;
      }
      if (af.atlas !== sheet) out.push(`${p} frame=${i} atlas=${af.atlas} expected=${sheet}`);
      if (!af.region || af.region.some((v, j) => !near(v, ef.region[j]))) {
        out.push(`${p} frame=${i} region=${rect(af.region)} expected=${rect(ef.region)}`);
      }
      if (!near(af.duration, ef.duration)) {
        out.push(`${p} frame=${i} duration=${num(af.duration)} expected=${num(ef.duration)}`);
      }
    }
  }
  return out;
}

interface Args {
  source: string;
  sheetAbs: string;
  sheetRes: string;
  /** Both set, or neither (sheet only). */
  scene?: string;
  node?: string;
}

/** A file argument: absolute as given; `res://…` or relative → under the project. */
function filePath(project: string, path: string): string {
  if (path.startsWith("/")) return path;
  return `${project}/${resPath(path).slice("res://".length)}`;
}

/** --scene and --node: both or neither. */
function sceneNode(inv: Invocation): { scene?: string; node?: string } {
  const { scene, node } = inv.flags as Record<string, string | undefined>;
  if (!scene !== !node) throw new UsageError("--scene and --node go together", inv.command.usage);
  return scene ? { scene: resPath(scene), node } : {};
}

function args(inv: Invocation): Args {
  const usage = inv.command.usage;
  const sheet = inv.flags.sheet as string | undefined;
  if (!sheet) throw new UsageError("--sheet is required", usage);
  const sheetAbs = filePath(inv.project, sheet);
  if (!sheetAbs.startsWith(`${inv.project}/`)) {
    throw new UsageError(`--sheet must be inside the project: ${sheet}`, usage);
  }
  return {
    source: filePath(inv.project, inv.positionals[0]),
    sheetAbs,
    sheetRes: `res://${sheetAbs.slice(inv.project.length + 1)}`,
    ...sceneNode(inv),
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
}

/** What a source gives: the sheet, the frame size, its animations, and (`.sprite`) its frame names. */
export interface Source {
  kind: "sprite" | "aseprite";
  sheet: Rgba;
  w: number;
  h: number;
  animations: AnimSpec[];
  doc?: SpriteDoc;
}

export function sourceKind(path: string): "sprite" | "aseprite" {
  if (path.endsWith(".sprite")) return "sprite";
  if (path.endsWith(".aseprite") || path.endsWith(".ase")) return "aseprite";
  throw new CommandError("unknown-source", `${path}: a sprite source is a .sprite, .aseprite or .ase file`);
}

/** Reads a source: `.sprite` here, `.aseprite` / `.ase` through agentsprite. */
export async function loadSource(project: string, source: string): Promise<Source> {
  const kind = sourceKind(source);
  if (!(await exists(source))) throw new CommandError("unknown-file", `no such file: ${source}`);
  if (kind === "sprite") {
    const doc = await parseSprite(source, project);
    return { kind, sheet: sheetOf(doc), w: doc.w, h: doc.h, animations: doc.animations, doc };
  }
  const tmp = await Deno.makeTempDir({ prefix: "gdcli-sprite-" });
  try {
    const out = `${tmp}/sheet.png`;
    const r = await asp.withDocument(source, async () => {
      await asp.exportHorizontalSheet(out);
      const size = await asp.canvasSize();
      return { size, animations: animationsFromTags(await asp.tags(), await asp.frameTimings(), size) };
    });
    return { kind, sheet: await readPng(out), w: r.size.w, h: r.size.h, animations: r.animations };
  } finally {
    await Deno.remove(tmp, { recursive: true }).catch(() => {});
  }
}

const FLAGS = { sheet: "string", scene: "string", node: "string" } as const;
const SOURCE = "<source.sprite|.aseprite>";

export const spriteCommands: Command[] = [
  {
    path: ["sprite", "build"],
    usage: `sprite build ${SOURCE} --sheet <png> [--scene <scene> --node <node>]`,
    summary: "write the sheet PNG (only if its pixels differ) and, with --scene/--node, one SpriteFrames animation per anim (.sprite) or tag (.aseprite, needs agentsprite)",
    positionals: { min: 1, max: 1 },
    flags: { ...FLAGS },
    async run(inv) {
      const a = args(inv);
      const src = await loadSource(inv.project, a.source);
      // Replace the sheet only when its pixels differ, so a rebuild of unchanged art does
      // not churn the committed PNG's bytes.
      const changed = !(await exists(a.sheetAbs)) || !compare(src.sheet, await readPng(a.sheetAbs)).identical;
      if (changed) await writePng(a.sheetAbs, src.sheet);
      const frames = src.sheet.w / src.w;
      if (!a.scene) {
        if (inv.json) return printJson({ sheet: a.sheetRes, sheet_changed: changed, frames, animations: src.animations }), 0;
        printOk(inv, { sheet: a.sheetRes, frames, sheet_changed: changed });
        return 0;
      }
      const r = (await callBridge(inv.project, "sprite.write", {
        scene: a.scene,
        node: a.node,
        sheet: a.sheetRes,
        animations: src.animations,
        reimport: changed ? [a.sheetRes] : [],
      })) as { written: ActualAnim[]; kept: string[] };
      if (inv.json) return printJson({ ...r, sheet: a.sheetRes, sheet_changed: changed }), 0;
      printOk(inv, { sheet: a.sheetRes, animations: r.written.length, sheet_changed: changed }, [
        ...r.written.map((w) => `anim ${w.name} ${kv({ frames: w.frames.length, speed: num(w.speed), loop: w.loop })}`),
        ...r.kept.map((k) => `kept ${k}`),
      ]);
      return 0;
    },
  },
  {
    path: ["sprite", "check"],
    usage: `sprite check ${SOURCE} --sheet <png> [--scene <scene> --node <node>]`,
    summary: "report drift between the source and the sheet (and, with --scene/--node, the SpriteFrames); exit 1 on drift (.aseprite needs agentsprite: SKIP without it)",
    positionals: { min: 1, max: 1 },
    flags: { ...FLAGS },
    async run(inv) {
      const a = args(inv);
      if (sourceKind(a.source) === "aseprite" && !(await asp.available())) {
        console.log("SKIP agentsprite not available");
        return 0;
      }
      const src = await loadSource(inv.project, a.source);
      const diffs: string[] = [];
      if (!(await exists(a.sheetAbs))) {
        diffs.push("sheet missing");
      } else {
        const c = compare(src.sheet, await readPng(a.sheetAbs));
        if (!c.sizeEqual) {
          diffs.push(`sheet size=${c.b.w}x${c.b.h} expected=${c.a.w}x${c.a.h}`);
        } else if (!c.identical) {
          const b = c.bbox;
          diffs.push(`sheet ${kv({ changed: c.changed, ...(b ? { bbox: `${b.x},${b.y},${b.w},${b.h}` } : {}) })}`);
        }
      }
      let actual: ActualAnim[] | undefined;
      if (a.scene) {
        const r = (await callBridge(inv.project, "sprite.read", { scene: a.scene, node: a.node })) as { animations: ActualAnim[] };
        actual = r.animations;
        diffs.push(...animationDiff(src.animations, actual, a.sheetRes));
      }
      const drift = diffs.length > 0;
      if (inv.json) {
        return printJson({ drift, differences: diffs, expected: src.animations, ...(actual ? { actual } : {}) }), drift ? 1 : 0;
      }
      printOk(inv, { drift }, diffs);
      return drift ? 1 : 0;
    },
  },
  {
    path: ["sprite", "preview"],
    usage: `sprite preview (${SOURCE} | --scene <scene> --node <node>) [--scale <n>] [--changes] [--out <png>]`,
    summary: "a PNG contact sheet: a row per animation (and, for a source, every frame), scaled; --changes adds what each frame changes; never inside the project unless --out says so",
    positionals: { min: 0, max: 1 },
    flags: { scene: "string", node: "string", scale: "string", changes: "bool", out: "string" },
    async run(inv) {
      const usage = inv.command.usage;
      const sn = sceneNode(inv);
      if (!inv.positionals.length === !sn.scene) throw new UsageError("give a source, or --scene and --node", usage);
      const scale = inv.flags.scale === undefined ? 4 : Number(inv.flags.scale);
      if (!Number.isInteger(scale) || scale < 1 || scale > 32) throw new UsageError("--scale must be a whole number 1-32", usage);
      const rows: PreviewRow[] = sn.scene
        ? await sceneRows(inv.project, sn.scene, sn.node!)
        : sourceRows(await loadSource(inv.project, filePath(inv.project, inv.positionals[0])));
      const withChanges = inv.flags.changes ? rows.flatMap((r) => r.kind === "anim" ? [r, changesRow(r)] : [r]) : rows;
      const img = contactSheet(withChanges, scale);
      const outFlag = inv.flags.out as string | undefined;
      const out = outFlag
        ? (outFlag.startsWith("/") ? outFlag : `${Deno.cwd()}/${outFlag}`)
        : await Deno.makeTempFile({ prefix: "gdcli-preview-", suffix: ".png" });
      await writePng(out, img);
      const records = withChanges.map((r, i) =>
        r.kind === "anim"
          ? `row ${i} anim ${r.name} ${kv({ frames: r.frames.length, fps: num(r.fps!), loop: r.loop!, durations: r.durations!.map(num).join(",") })}`
          : r.kind === "changes"
          ? `row ${i} changes ${r.name}`
          : `row ${i} frames ${r.frames.length}`
      );
      if (inv.json) {
        return printJson({
          out,
          scale,
          w: img.w,
          h: img.h,
          rows: withChanges.map(({ frames, ...r }) => ({ ...r, frames: frames.length })),
        }), 0;
      }
      printOk({ ...inv, limit: Math.max(inv.limit, records.length) }, { out, scale, rows: withChanges.length }, records);
      return 0;
    },
  },
];

// --- previews ------------------------------------------------------------------------------

export interface PreviewRow {
  kind: "anim" | "frames" | "changes";
  name?: string;
  frames: Rgba[];
  fps?: number;
  loop?: boolean;
  durations?: number[];
}

function crop(img: Rgba, [x, y, w, h]: number[]): Rgba {
  const out = blank(w, h);
  copyRect(img, [x, y, w, h], out, 0, 0);
  return out;
}

/** Relative durations as written: `.sprite` keeps its `*N`; Aseprite's are already relative. */
function sourceRows(src: Source): PreviewRow[] {
  const rows: PreviewRow[] = src.animations.map((a) => ({
    kind: "anim",
    name: a.name,
    frames: a.frames.map((f) => crop(src.sheet, f.region)),
    fps: a.speed,
    loop: a.loop,
    durations: a.frames.map((f) => f.duration),
  }));
  const n = src.sheet.w / src.w;
  rows.push({ kind: "frames", frames: Array.from({ length: n }, (_, i) => crop(src.sheet, [i * src.w, 0, src.w, src.h])) });
  return rows;
}

async function sceneRows(project: string, scene: string, node: string): Promise<PreviewRow[]> {
  const r = (await callBridge(project, "sprite.read", { scene, node })) as { animations: ActualAnim[] };
  const sheets = new Map<string, Rgba>();
  const texture = async (res: string) => {
    if (!sheets.has(res)) sheets.set(res, await readPng(`${project}/${res.slice("res://".length)}`));
    return sheets.get(res)!;
  };
  const rows: PreviewRow[] = [];
  for (const a of r.animations) {
    const frames: Rgba[] = [];
    for (const [i, f] of a.frames.entries()) {
      if (f.atlas && f.region) frames.push(crop(await texture(f.atlas), f.region));
      else if (f.path?.endsWith(".png")) frames.push(await texture(f.path));
      else throw new CommandError("unsupported-texture", `anim ${a.name} frame ${i}: a ${f.texture} can't be previewed (only AtlasTextures and PNG textures)`);
    }
    rows.push({ kind: "anim", name: a.name, frames, fps: a.speed, loop: a.loop, durations: a.frames.map((f) => f.duration) });
  }
  return rows;
}

/** Each frame's changes from the frame before it (the first against the last). */
function changesRow(r: PreviewRow): PreviewRow {
  const n = r.frames.length;
  return { kind: "changes", name: r.name, frames: r.frames.map((f, i) => diffImage(f, r.frames[(i + n - 1) % n])) };
}

const BACKGROUND: [number, number, number, number] = [48, 48, 48, 255];

/** Rows top-down, frames left to right, each on a checker, `scale`d, with gaps between. */
export function contactSheet(rows: PreviewRow[], scale: number): Rgba {
  const gap = 2 * scale;
  const rowH = rows.map((r) => Math.max(1, ...r.frames.map((f) => f.h)) * scale);
  const rowW = rows.map((r) => r.frames.reduce((x, f) => x + f.w * scale + gap, gap));
  const out = blank(Math.max(gap, ...rowW), rowH.reduce((y, h) => y + h + gap, gap));
  fillRect(out, 0, 0, out.w, out.h, BACKGROUND);
  let y = gap;
  rows.forEach((r, i) => {
    let x = gap;
    for (const f of r.frames) {
      checker(out, x, y, f.w * scale, f.h * scale, Math.max(1, scale) * 2);
      drawOver(f, out, x, y, scale);
      x += f.w * scale + gap;
    }
    y += rowH[i] + gap;
  });
  return out;
}
