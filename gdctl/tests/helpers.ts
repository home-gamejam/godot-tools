// Shared helpers for gdctl tests: run the real CLI against a temp copy of the project
// (including .godot/, so no re-import), committed as a git baseline.

export const GDCTL_DIR = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
export const SHIM = `${GDCTL_DIR}/gdctl`;
export const PROJECT = GDCTL_DIR.replace(/\/tools\/gdctl$/, "");
const SKIP = new Set([".git", "node_modules"]);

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
  const dir = await Deno.makeTempDir({ prefix: "gdctl-test-" });
  try {
    const entries = [...Deno.readDirSync(PROJECT)].map((e) => e.name).filter((n) => !SKIP.has(n));
    await must("cp", ["-a", ...entries.map((n) => `${PROJECT}/${n}`), dir], PROJECT);
    await must("git", ["init", "-q"], dir);
    await must("git", ["add", "-A"], dir);
    await must("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"], dir);
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

export const gdctl = (dir: string, ...args: string[]) => exec(SHIM, args, dir);

export async function ok(dir: string, ...args: string[]): Promise<string> {
  const r = await gdctl(dir, ...args);
  if (r.code !== 0) throw new Error(`gdctl ${args.join(" ")} exited ${r.code}:\n${r.stdout}${r.stderr}`);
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
