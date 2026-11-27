// CLI side of the editor-bridge transport (addon/agent_bridge/plugin.gd).
//
// One-shot: write {"command", "args"} to a temp request file, launch
// `godot --headless --editor --path <project>` with GDCLI_REQUEST / GDCLI_RESPONSE set,
// read the response file. Godot's own stdout is never parsed; it is only shown
// (last 20 lines) when no usable response comes back.

import { CommandError } from "./output.ts";

export const GODOT = Deno.env.get("GODOT") ?? "godot";

/**
 * The CLI-to-addon protocol version: the same integer as the addon's `version.gd`
 * (`const BRIDGE_VERSION`). Every response must carry it; see `checkVersion`.
 */
export const BRIDGE_VERSION = 2;

/** Where a project keeps its copy of the addon. */
export const ADDON_RES = "res://addons/agent_bridge";

/**
 * The `BRIDGE_VERSION` in a project's copy of the addon (read from `version.gd` as text),
 * or null when the addon or its stamp is missing.
 */
export function projectBridgeVersion(project: string): number | null {
  try {
    const text = Deno.readTextFileSync(`${project}/addons/agent_bridge/version.gd`);
    const m = text.match(/^const\s+BRIDGE_VERSION\s*:?=\s*(\d+)/m);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

export function outdated(found: number | null | undefined): CommandError {
  return new CommandError(
    "addon-outdated",
    `project addon is v${found ?? "none"}, gdcli is v${BRIDGE_VERSION}; run: gdcli addon sync`,
  );
}
export const TIMEOUT_MS = 120_000;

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

/**
 * Runs Godot with a timeout, capturing stdout and stderr as one text in the order Godot
 * wrote them (chunk by chunk), so a failure's last lines show both.
 */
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
  const chunks: string[] = [];
  const collect = async (stream: ReadableStream<Uint8Array>) => {
    const dec = new TextDecoder();
    for await (const bytes of stream) chunks.push(dec.decode(bytes, { stream: true }));
    chunks.push(dec.decode());
  };
  const [status] = await Promise.all([child.status, collect(child.stdout), collect(child.stderr)]);
  return { code: status.code, output: stripAnsi(chunks.join("")), timedOut: signal.aborted };
}

export function stripAnsi(s: string): string {
  // deno-lint-ignore no-control-regex
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

export function lastLines(s: string, n = 20): string[] {
  return s.trimEnd().split("\n").slice(-n);
}

/** Sends one request to the editor bridge and returns its `result`. */
export function callBridge(
  project: string,
  command: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  return exchange(project, ["--headless", "--editor", "--path", project], { command, args });
}

/**
 * The transport shared by the editor bridge and the runtime runner: writes `request` to a
 * temp file, runs Godot with GDCLI_REQUEST / GDCLI_RESPONSE (plus `env`), and returns the
 * response's `result` or throws its error.
 *
 * A response whose `bridge_version` is missing or differs from BRIDGE_VERSION is
 * `addon-outdated`, whatever it says. When there is no usable response, a runner's
 * `gdcli-runner bridge_version=<n>` line or the project's `version.gd` tells whether a
 * stale addon is the likely cause.
 */
export async function exchange(
  project: string,
  godotArgs: string[],
  request: unknown,
  env: Record<string, string> = {},
  timeoutMs = TIMEOUT_MS,
): Promise<unknown> {
  const dir = await Deno.makeTempDir({ prefix: "gdcli-" });
  try {
    const requestPath = `${dir}/request.json`;
    const responsePath = `${dir}/response.json`;
    await Deno.writeTextFile(requestPath, JSON.stringify(request));
    const run = await runGodot(godotArgs, {
      ...env,
      GDCLI_REQUEST: requestPath,
      GDCLI_RESPONSE: responsePath,
    }, timeoutMs);
    let parsed: {
      ok?: boolean;
      result?: unknown;
      error?: { code: string; message: string };
      bridge_version?: number;
    };
    try {
      parsed = JSON.parse(await Deno.readTextFile(responsePath));
    } catch {
      const runner = run.output.match(/^gdcli-runner bridge_version=(\d+)$/m);
      const found = runner ? Number(runner[1]) : projectBridgeVersion(project);
      if (found !== BRIDGE_VERSION) throw outdated(found);
      const why = run.timedOut
        ? `Godot timed out after ${timeoutMs / 1000}s`
        : `no usable response from Godot (exit ${run.code})`;
      throw new CommandError("bridge-failed", why, lastLines(run.output));
    }
    if (parsed.bridge_version !== BRIDGE_VERSION) throw outdated(parsed.bridge_version);
    if (parsed.ok) return parsed.result;
    const error = parsed.error ?? { code: "bridge-failed", message: "malformed response" };
    throw new CommandError(error.code, error.message);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}
