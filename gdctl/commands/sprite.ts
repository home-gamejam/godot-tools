// `sprite build|check` — a node's SpriteFrames generated from an Aseprite file's tags.
//
// agentsprite exports the horizontal sheet and reports tags and frame durations; the
// animations are computed here (`animationsFromTags`) and written by the editor bridge
// (addons/agent_bridge/commands/sprite.gd). Animations that match no tag are kept.

import * as asp from "../agentsprite.ts";
import { callBridge, resPath } from "../bridge.ts";
import type { Command, Invocation } from "../cli.ts";
import { CommandError, kv, printJson, printOk, UsageError } from "../output.ts";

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
  scene: string;
  node: string;
}

/** A file argument: absolute as given; `res://…` or relative → under the project. */
function filePath(project: string, path: string): string {
  if (path.startsWith("/")) return path;
  return `${project}/${resPath(path).slice("res://".length)}`;
}

function args(inv: Invocation): Args {
  const usage = inv.command.usage;
  const { sheet, scene, node } = inv.flags as Record<string, string | undefined>;
  if (!sheet || !scene || !node) throw new UsageError("--sheet, --scene and --node are required", usage);
  const sheetAbs = filePath(inv.project, sheet);
  if (!sheetAbs.startsWith(`${inv.project}/`)) {
    throw new UsageError(`--sheet must be inside the project: ${sheet}`, usage);
  }
  return {
    source: filePath(inv.project, inv.positionals[0]),
    sheetAbs,
    sheetRes: `res://${sheetAbs.slice(inv.project.length + 1)}`,
    scene: resPath(scene),
    node,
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

/** Exports the sheet to `out` and returns the animations `build` writes. */
async function fromSource(source: string, out: string): Promise<AnimSpec[]> {
  if (!(await exists(source))) throw new CommandError("unknown-file", `no such file: ${source}`);
  return await asp.withDocument(source, async () => {
    await asp.exportHorizontalSheet(out);
    return animationsFromTags(await asp.tags(), await asp.frameTimings(), await asp.canvasSize());
  });
}

const FLAGS = { sheet: "string", scene: "string", node: "string" } as const;

export const spriteCommands: Command[] = [
  {
    path: ["sprite", "build"],
    usage: "sprite build <source.aseprite> --sheet <png> --scene <scene> --node <node>",
    summary: "export the sheet and write one SpriteFrames animation per Aseprite tag (needs agentsprite)",
    positionals: { min: 1, max: 1 },
    flags: { ...FLAGS },
    async run(inv) {
      const a = args(inv);
      // Export to a temp file and replace the sheet only when its pixels differ, so a
      // rebuild of unchanged art does not churn the committed PNG's bytes.
      const tmp = await Deno.makeTempDir({ prefix: "gdctl-sprite-" });
      let anims: AnimSpec[];
      let changed = true;
      try {
        const exported = `${tmp}/sheet.png`;
        anims = await fromSource(a.source, exported);
        if (await exists(a.sheetAbs)) changed = !(await asp.compare(exported, a.sheetAbs)).identical;
        if (changed) await Deno.copyFile(exported, a.sheetAbs);
      } finally {
        await Deno.remove(tmp, { recursive: true }).catch(() => {});
      }
      const r = (await callBridge(inv.project, "sprite.write", {
        scene: a.scene,
        node: a.node,
        sheet: a.sheetRes,
        animations: anims,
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
    usage: "sprite check <source.aseprite> --sheet <png> --scene <scene> --node <node>",
    summary: "report drift between the Aseprite file and the sheet/SpriteFrames; exit 1 on drift (needs agentsprite; SKIP without it)",
    positionals: { min: 1, max: 1 },
    flags: { ...FLAGS },
    async run(inv) {
      const a = args(inv);
      if (!(await asp.available())) {
        console.log("SKIP agentsprite not available");
        return 0;
      }
      const tmp = await Deno.makeTempDir({ prefix: "gdctl-sprite-" });
      const diffs: string[] = [];
      let expected: AnimSpec[];
      try {
        const exported = `${tmp}/sheet.png`;
        expected = await fromSource(a.source, exported);
        if (!(await exists(a.sheetAbs))) {
          diffs.push("sheet missing");
        } else {
          const c = await asp.compare(exported, a.sheetAbs);
          if (!c.sizeEqual) {
            diffs.push(`sheet size=${c.b.w}x${c.b.h} expected=${c.a.w}x${c.a.h}`);
          } else if (!c.identical) {
            const b = c.bbox;
            diffs.push(`sheet ${kv({ changed: c.changed, ...(b ? { bbox: `${b.x},${b.y},${b.w},${b.h}` } : {}) })}`);
          }
        }
      } finally {
        await Deno.remove(tmp, { recursive: true }).catch(() => {});
      }
      const r = (await callBridge(inv.project, "sprite.read", { scene: a.scene, node: a.node })) as {
        animations: ActualAnim[];
      };
      diffs.push(...animationDiff(expected, r.animations, a.sheetRes));
      const drift = diffs.length > 0;
      if (inv.json) return printJson({ drift, differences: diffs, expected, actual: r.animations }), drift ? 1 : 0;
      printOk(inv, { drift }, diffs);
      return drift ? 1 : 0;
    },
  },
];
