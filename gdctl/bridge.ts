// CLI side of the editor-bridge transport (addons/agent_bridge/plugin.gd).
//
// One-shot: write {"command", "args"} to a temp request file, launch
// `godot --headless --editor --path <project>` with GDCTL_REQUEST / GDCTL_RESPONSE set,
// read the response file. Godot's own stdout is never parsed; it is only shown
// (last 20 lines) when no usable response comes back.

import { CommandError } from "./output.ts";

export const GODOT = Deno.env.get("GODOT") ?? "godot";
const TIMEOUT_MS = 120_000;

/** Walks up from `start` to the nearest directory containing project.godot. */
export function findProject(start = Deno.cwd()): string {
  let dir = start;
  while (true) {
    try {
      if (Deno.statSync(`${dir}/project.godot`).isFile) return dir;
    } catch { /* keep walking */ }
    const parent = dir.replace(/\/[^/]*$/, "") || "/";
    if (parent === dir) break;
    dir = parent;
  }
  throw new CommandError("no-project", `no project.godot in ${start} or any parent`);
}

/** Normalizes a project path argument to `res://...`. */
export function resPath(path: string): string {
  if (path.startsWith("res://")) return path;
  return "res://" + path.replace(/^\.\//, "").replace(/^\/+/, "");
}

export interface RunResult {
  code: number;
  output: string;
  timedOut: boolean;
}

/** Runs Godot with a timeout, capturing combined stdout/stderr. */
export async function runGodot(
  args: string[],
  env: Record<string, string> = {},
  timeoutMs = TIMEOUT_MS,
): Promise<RunResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let child: Deno.ChildProcess;
  try {
    child = new Deno.Command(GODOT, { args, env, stdout: "piped", stderr: "piped", signal }).spawn();
  } catch (e) {
    throw new CommandError("godot-missing", `cannot run ${GODOT}: ${(e as Error).message}`);
  }
  const out = await child.output();
  const dec = new TextDecoder();
  return {
    code: out.code,
    output: stripAnsi(dec.decode(out.stdout) + dec.decode(out.stderr)),
    timedOut: signal.aborted,
  };
}

export function stripAnsi(s: string): string {
  // deno-lint-ignore no-control-regex
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

export function lastLines(s: string, n = 20): string[] {
  return s.trimEnd().split("\n").slice(-n);
}

/** Sends one request to the editor bridge and returns its `result`. */
export async function callBridge(
  project: string,
  command: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const dir = await Deno.makeTempDir({ prefix: "gdctl-" });
  try {
    const request = `${dir}/request.json`;
    const response = `${dir}/response.json`;
    await Deno.writeTextFile(request, JSON.stringify({ command, args }));
    const run = await runGodot(["--headless", "--editor", "--path", project], {
      GDCTL_REQUEST: request,
      GDCTL_RESPONSE: response,
    });
    let parsed: { ok?: boolean; result?: unknown; error?: { code: string; message: string } };
    try {
      parsed = JSON.parse(await Deno.readTextFile(response));
    } catch {
      const why = run.timedOut
        ? `Godot timed out after ${TIMEOUT_MS / 1000}s`
        : `no usable response from Godot (exit ${run.code})`;
      throw new CommandError("bridge-failed", why, lastLines(run.output));
    }
    if (parsed.ok) return parsed.result;
    const error = parsed.error ?? { code: "bridge-failed", message: "malformed response" };
    throw new CommandError(error.code, error.message);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}
