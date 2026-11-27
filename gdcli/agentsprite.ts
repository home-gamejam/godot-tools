// The only gdcli module that runs `agentsprite` (the user's Aseprite-driving image CLI).
//
// agentsprite talks to a daemon with ONE active document, so every call here runs
// sequentially. `withDocument` opens a file, runs the body, closes it again (only if this
// call opened it) and re-activates whatever document was active before.
//
// Aseprite frame numbers are 1-based; they stay 1-based in these types. Godot's 0-based
// SpriteFrames indices are computed by the callers from `frame - 1`.
//
// Any ERR reply or a missing binary is gdcli error `agentsprite-failed`, exit 1.

import { CommandError } from "./output.ts";

export const AGENTSPRITE = Deno.env.get("AGENTSPRITE") ?? "agentsprite";

/** An Aseprite tag; `from` / `to` are 1-based and inclusive. repeats 0 = infinite. */
export type Tag = { name: string; from: number; to: number; direction: string; repeats: number };
/** One Aseprite frame's duration; `frame` is 1-based. */
export type FrameTiming = { frame: number; durationMs: number };
/** Coverage grid: one string per row, one char per pixel: "#" alpha 255, "+" partial, "." alpha 0. */
export type AlphaGrid = { w: number; h: number; rows: string[] };

export interface CompareResult {
  identical: boolean;
  sizeEqual: boolean;
  a: { w: number; h: number };
  b: { w: number; h: number };
  changed: number;
  bbox: { x: number; y: number; w: number; h: number } | null;
}

/** Thrown when the binary cannot be started (`sprite check` turns this into SKIP). */
export class AgentspriteMissing extends CommandError {
  constructor(message: string) {
    super("agentsprite-failed", message);
  }
}

/** Runs one agentsprite command; returns its reply lines (first starts with "OK"). */
export async function call(...args: string[]): Promise<string[]> {
  let out: Deno.CommandOutput;
  try {
    out = await new Deno.Command(AGENTSPRITE, { args, stdout: "piped", stderr: "piped" }).output();
  } catch (e) {
    throw new AgentspriteMissing(`cannot run ${AGENTSPRITE}: ${(e as Error).message}`);
  }
  const dec = new TextDecoder();
  const stdout = dec.decode(out.stdout);
  const lines = stdout.replace(/\n$/, "").split("\n");
  if (out.code !== 0 || !lines[0].startsWith("OK")) {
    const msg = (stdout + dec.decode(out.stderr)).trim().replace(/^ERR\s*/, "");
    throw new CommandError("agentsprite-failed", `agentsprite ${args[0]}: ${msg || `exit ${out.code}`}`);
  }
  return lines;
}

/** True when the agentsprite binary can be run. */
export async function available(): Promise<boolean> {
  try {
    await new Deno.Command(AGENTSPRITE, { args: ["help"], stdout: "null", stderr: "null" }).output();
    return true;
  } catch {
    return false;
  }
}

/** Parses an `OK <json>` reply. */
function json<T>(lines: string[]): T {
  return JSON.parse(lines[0].replace(/^OK\s*/, "")) as T;
}

/** Parses `k=v` pairs from a reply line. */
function pairs(line: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of line.matchAll(/(\w+)=(\S+)/g)) out[m[1]] = m[2];
  return out;
}

/** The active document's path, or "" when none is active. */
async function activeFile(): Promise<string> {
  try {
    return pairs((await call("status"))[0]).file ?? "";
  } catch (e) {
    if (e instanceof AgentspriteMissing) throw e;
    return ""; // ERR no active sprite
  }
}

/**
 * Opens `path` (absolute), runs `fn`, then closes it — discarding any changes `fn` made —
 * unless it was already open, and re-activates the previously active document.
 */
export async function withDocument<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const previous = await activeFile();
  const reply = (await call("open", path))[0];
  // "OK file=<path>" means this call opened it; "OK" (already active) or "already-open" not.
  const opened = /^OK file=/.test(reply) && !/already-open/.test(reply);
  try {
    return await fn();
  } finally {
    if (opened) await call("close", "--discard").catch(() => {});
    if (previous && previous !== path) await call("open", previous).catch(() => {});
  }
}

/** Tags of the active document (1-based frames). */
export async function tags(): Promise<Tag[]> {
  const raw = json<{ name: string; from: number; to: number; direction: string; repeats: number }[]>(
    await call("tag", "list", "--json"),
  );
  return raw.map((t) => ({ name: t.name, from: t.from, to: t.to, direction: t.direction, repeats: t.repeats }));
}

/** Frame durations of the active document (1-based frames). */
export async function frameTimings(): Promise<FrameTiming[]> {
  const raw = json<{ frame: number; duration: number }[]>(await call("frame", "list", "--json"));
  return raw.map((f) => ({ frame: f.frame, durationMs: f.duration }));
}

/** Sets frame `frame`'s (1-based) duration in the active document. */
export async function setFrameDuration(frame: number, ms: number): Promise<void> {
  await call("frame", "duration", String(frame), String(ms));
}

/** Saves the active document (to its own path). */
export async function save(): Promise<void> {
  await call("save");
}

/** Canvas size of the active document. */
export async function canvasSize(): Promise<{ w: number; h: number }> {
  const p = pairs((await call("status"))[0]);
  return { w: Number(p.width), h: Number(p.height) };
}

/** Exports every frame of the active document as a horizontal strip to `out` (absolute). */
export async function exportHorizontalSheet(out: string): Promise<void> {
  await call("export", out, "--sheet", "horizontal");
}

/** Alpha coverage of the active document (composited), optionally cropped to a region. */
export async function alphaGrid(region?: { x: number; y: number; w: number; h: number }): Promise<AlphaGrid> {
  const args = ["image", "get", "--composite", "--format", "alpha"];
  if (region) args.push("--region", `${region.x},${region.y},${region.w},${region.h}`);
  const lines = await call(...args);
  const head = pairs(lines[0]);
  const w = Number(head.w), h = Number(head.h);
  const rows = lines.slice(1, 1 + h).map((l) => l.trim().split(/\s+/).join(""));
  if (rows.length !== h || rows.some((r) => r.length !== w)) {
    throw new CommandError("agentsprite-failed", `agentsprite image get: malformed alpha grid (${w}x${h})`);
  }
  return { w, h, rows };
}

/** Pixel-compares two PNG files (absolute paths). */
export async function compare(a: string, b: string): Promise<CompareResult> {
  const r = json<{
    identical: boolean;
    size_equal: boolean;
    a: { w: number; h: number };
    b: { w: number; h: number };
    pixels: { changed: number; bbox: CompareResult["bbox"] } | null;
  }>(await call("image", "compare", a, b, "--json"));
  return {
    identical: r.identical,
    sizeEqual: r.size_equal,
    a: r.a,
    b: r.b,
    changed: r.pixels?.changed ?? 0,
    bbox: r.pixels?.bbox ?? null,
  };
}
