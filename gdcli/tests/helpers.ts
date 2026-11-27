// Shared helpers for gdcli tests: run the real CLI against a temp copy of the fixture
// project (fixtures/platformer/, a copy of space-platformer-2's game) with gdcli's addon
// (gdcli/addon/agent_bridge/) copied in at addons/agent_bridge/, committed as a git
// baseline.
//
// The fixture's .godot/ import cache is not committed: the first test run imports a
// copy and saves its .godot/ back into fixtures/platformer/ (gitignored), so later runs skip
// the import.

export const GDCLI_DIR = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
export const SHIM = `${GDCLI_DIR}/gdcli`;
export const REPO = GDCLI_DIR.replace(/\/gdcli$/, "");
export const PROJECT = `${REPO}/fixtures/platformer`;
export const ADDON = `${GDCLI_DIR}/addon/agent_bridge`;
const GODOT = Deno.env.get("GODOT") ?? "godot";
const SKIP = new Set([".git", "node_modules"]);

function exists(path: string): boolean {
  try {
    Deno.statSync(path);
    return true;
  } catch {
    return false;
  }
}

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

export async function exec(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): Promise<Run> {
  const out = await new Deno.Command(cmd, { args, cwd, env, stdout: "piped", stderr: "piped" }).output();
  const dec = new TextDecoder();
  return { code: out.code, stdout: dec.decode(out.stdout), stderr: dec.decode(out.stderr) };
}

export async function must(cmd: string, args: string[], cwd: string): Promise<string> {
  const r = await exec(cmd, args, cwd);
  if (r.code !== 0) throw new Error(`${cmd} ${args.join(" ")} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout;
}

/** Copies the project to a temp dir and commits it as a baseline. */
export async function withCopy(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: "gdcli-test-" });
  try {
    const entries = [...Deno.readDirSync(PROJECT)].map((e) => e.name).filter((n) => !SKIP.has(n));
    await must("cp", ["-a", ...entries.map((n) => `${PROJECT}/${n}`), dir], PROJECT);
    await must("mkdir", ["-p", `${dir}/addons`], dir);
    await must("cp", ["-a", ADDON, `${dir}/addons/`], dir);
    if (!exists(`${PROJECT}/.godot`)) {
      await must("timeout", ["300", GODOT, "--headless", "--path", dir, "--import"], dir);
      await must("cp", ["-a", `${dir}/.godot`, PROJECT], dir);
    }
    await must("git", ["init", "-q"], dir);
    await must("git", ["add", "-A"], dir);
    await must("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"], dir);
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

export const gdcli = (dir: string, ...args: string[]) => exec(SHIM, args, dir);

export async function ok(dir: string, ...args: string[]): Promise<string> {
  const r = await gdcli(dir, ...args);
  if (r.code !== 0) throw new Error(`gdcli ${args.join(" ")} exited ${r.code}:\n${r.stdout}${r.stderr}`);
  if (!r.stdout.startsWith("OK") && !args.includes("--json")) throw new Error(`no OK line:\n${r.stdout}`);
  return r.stdout;
}

export function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

export function assertEquals<T>(actual: T, expected: T, msg = ""): void {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg}\nexpected: ${e}\nactual:   ${a}`);
}
