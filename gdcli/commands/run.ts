// `run`, `shot`, `test` — run a scene with scripted input through the runtime runner
// (addon/agent_bridge/runtime_runner.gd, a `-s` script: reads only, never saves), and
// wrap the gameplay test suite.
//
// Headless unless screenshots are requested; rendered mode uses the persistent virtual
// display from `xvfb-ensure` and never passes --headless (it forces the dummy renderer).

import { exchange, lastLines, resPath, runGodot, TIMEOUT_MS } from "../bridge.ts";
import type { Command, Invocation } from "../cli.ts";
import { CommandError, kv, printJson, printOk, table, UsageError } from "../output.ts";

const RUNNER = "res://addons/agent_bridge/runtime_runner.gd";

export interface InputRange {
  from: number;
  to: number;
  action: string;
}

interface Sample {
  frame: number;
  values: Record<string, string>;
}

interface Eval {
  frame: number;
  expr: string;
  value?: string;
  error?: string;
}

interface RunResult {
  frames_run: number;
  stopped_by: "frames" | "stop_when";
  samples: Sample[];
  evals: Eval[];
  shots: { frame: number; path: string }[];
}

export interface RunRequest {
  scene: string;
  frames: number;
  inputs: InputRange[];
  watch: string[];
  every: number;
  eval: { frame: number; expr: string }[];
  shots: number[];
  debug_collisions: boolean;
  out_dir: string;
  stop_when?: string;
}

/**
 * Parses an input timeline: space-separated `<from>[-<to>]:<action>[+<action>…]`, frames
 * inclusive (`"0-59:move_right 20:jump 60-119:move_right+run"`). Throws UsageError when
 * malformed; whether an action exists is checked by the runner (`unknown-action`).
 */
export function parseInputSpec(spec: string, usage?: string): InputRange[] {
  const ranges: InputRange[] = [];
  for (const token of spec.trim().split(/\s+/).filter(Boolean)) {
    const m = token.match(/^(\d+)(?:-(\d+))?:([A-Za-z_]\w*(?:\+[A-Za-z_]\w*)*)$/);
    if (!m) {
      throw new UsageError(`bad input spec "${token}" (expected <from>[-<to>]:<action>[+<action>…])`, usage);
    }
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from) throw new UsageError(`bad input spec "${token}": range ends before it starts`, usage);
    for (const action of m[3].split("+")) ranges.push({ from, to, action });
  }
  return ranges;
}

function intFlag(inv: Invocation, name: string, fallback: number, min = 0): number {
  const raw = inv.flags[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) {
    throw new UsageError(`--${name} must be an integer >= ${min}`, inv.command.usage);
  }
  return n;
}

function frameList(text: string, usage: string): number[] {
  return text.split(",").map((s) => {
    const n = Number(s.trim());
    if (s.trim() === "" || !Number.isInteger(n) || n < 0) {
      throw new UsageError(`bad frame list "${text}" (expected f1,f2,…)`, usage);
    }
    return n;
  });
}

/** Starts or reuses the virtual display; returns the DISPLAY value. */
export async function ensureDisplay(): Promise<string> {
  let out: Deno.CommandOutput;
  try {
    out = await new Deno.Command("xvfb-ensure", { stdout: "piped", stderr: "piped" }).output();
  } catch (e) {
    throw new CommandError("no-display", `cannot run xvfb-ensure: ${(e as Error).message}`);
  }
  const dec = new TextDecoder();
  const m = dec.decode(out.stdout).match(/export DISPLAY="?([^"\s]+)"?/);
  if (out.code !== 0 || !m) {
    throw new CommandError("no-display", `xvfb-ensure failed (exit ${out.code})`, lastLines(dec.decode(out.stderr)));
  }
  return m[1];
}

/** Runs the runtime runner on `req`: rendered (virtual display) iff shots are requested. */
export async function runScene(project: string, req: RunRequest): Promise<RunResult> {
  const common = ["--fixed-fps", "60", "--path", project, "-s", RUNNER];
  let args: string[];
  const env: Record<string, string> = {};
  if (req.shots.length) {
    env.DISPLAY = await ensureDisplay();
    args = ["--rendering-driver", "opengl3", "--audio-driver", "Dummy", ...common];
  } else {
    args = ["--headless", ...common];
  }
  // Leave room for long runs: real time is roughly frames / 60 s plus startup.
  const timeout = TIMEOUT_MS + req.frames * 50;
  return (await exchange(project, args, req, env, timeout)) as RunResult;
}

function baseRequest(inv: Invocation, frames: number): RunRequest {
  const input = inv.flags.input;
  return {
    scene: resPath(inv.positionals[0]),
    frames,
    inputs: typeof input === "string" ? parseInputSpec(input, inv.command.usage) : [],
    watch: [],
    every: 0,
    eval: [],
    shots: [],
    debug_collisions: inv.flags["debug-collisions"] === true,
    out_dir: "",
  };
}

function outDir(): Promise<string> {
  return Deno.makeTempDir({ prefix: "gdcli-shots-" });
}

export const runCommands: Command[] = [
  {
    path: ["run"],
    usage:
      "run <scene> [--frames N] [--input <spec>] [--watch <a,b,…>] [--every K] " +
      "[--eval <frame>:<expr>]... [--stop-when <expr>] [--shot <f1,f2,…> | --shot-every K] " +
      "[--debug-collisions] [--out <dir>]",
    summary: "run a scene with scripted input; sample values, eval expressions, save frames",
    positionals: { min: 1, max: 1 },
    flags: {
      frames: "string",
      input: "string",
      watch: "string",
      every: "string",
      eval: "list",
      "stop-when": "string",
      shot: "string",
      "shot-every": "string",
      "debug-collisions": "bool",
      out: "string",
    },
    async run(inv) {
      const usage = inv.command.usage;
      const frames = intFlag(inv, "frames", 300, 1);
      const req = baseRequest(inv, frames);
      if (typeof inv.flags.watch === "string") {
        req.watch = inv.flags.watch.split(",").map((w) => w.trim()).filter(Boolean);
      }
      req.every = intFlag(inv, "every", 30);
      req.eval = ((inv.flags.eval as string[] | undefined) ?? []).map((e) => {
        const m = e.match(/^(\d+):(.+)$/s);
        if (!m) throw new UsageError(`bad --eval "${e}" (expected <frame>:<expr>)`, usage);
        return { frame: Number(m[1]), expr: m[2] };
      });
      if (typeof inv.flags["stop-when"] === "string") req.stop_when = inv.flags["stop-when"];
      if (inv.flags.shot !== undefined && inv.flags["shot-every"] !== undefined) {
        throw new UsageError("--shot and --shot-every are exclusive", usage);
      }
      if (typeof inv.flags.shot === "string") req.shots = frameList(inv.flags.shot, usage);
      const shotEvery = intFlag(inv, "shot-every", 0, 1);
      if (shotEvery) {
        for (let f = 0; f < frames; f += shotEvery) req.shots.push(f);
      }
      const late = req.shots.find((f) => f >= frames);
      if (late !== undefined) throw new UsageError(`--shot frame ${late} is not below --frames ${frames}`, usage);
      if (req.shots.length) {
        req.out_dir = typeof inv.flags.out === "string" ? absolute(inv.flags.out) : await outDir();
      } else if (inv.flags.out !== undefined) {
        throw new UsageError("--out needs --shot or --shot-every", usage);
      }

      const r = await runScene(inv.project, req);
      if (inv.json) return printJson(r), 0;
      const records: string[] = [];
      if (req.watch.length) {
        records.push(...table(
          ["frame", ...req.watch],
          r.samples.map((s) => [String(s.frame), ...req.watch.map((w) => s.values[w] ?? "<missing>")]),
        ));
      }
      for (const e of r.evals) {
        const tail: Record<string, string> = e.error !== undefined ? { error: e.error } : { value: e.value ?? "" };
        records.push(`eval ${kv({ frame: e.frame, expr: e.expr, ...tail })}`);
      }
      for (const s of r.shots) records.push(`shot ${kv({ frame: s.frame, path: s.path })}`);
      printOk(inv, { frames: r.frames_run, stopped_by: r.stopped_by }, records);
      return 0;
    },
  },
  {
    path: ["shot"],
    usage: "shot <scene> [--frame N] [--input <spec>] [--debug-collisions] [--out <path.png>]",
    summary: "render one frame of a scene to a PNG (default: frame 30, under the OS temp dir)",
    positionals: { min: 1, max: 1 },
    flags: { frame: "string", input: "string", "debug-collisions": "bool", out: "string" },
    async run(inv) {
      const frame = intFlag(inv, "frame", 30);
      const req = baseRequest(inv, frame + 1);
      req.shots = [frame];
      req.out_dir = await outDir();
      const r = await runScene(inv.project, req);
      const shot = r.shots.find((s) => s.frame === frame);
      if (!shot) throw new CommandError("shot-failed", `no frame ${frame} captured (ran ${r.frames_run} frames)`);
      let path = shot.path;
      if (typeof inv.flags.out === "string") {
        path = absolute(inv.flags.out);
        await Deno.copyFile(shot.path, path);
        await Deno.remove(req.out_dir, { recursive: true }).catch(() => {});
      }
      if (inv.json) return printJson({ ...r, shots: [{ frame, path }] }), 0;
      printOk(inv, { path });
      return 0;
    },
  },
  {
    path: ["test"],
    usage: "test",
    summary: "run the gameplay tests (tests/run_tests.gd) headless",
    positionals: { min: 0, max: 0 },
    async run(inv) {
      const run = await runGodot(
        ["--headless", "--fixed-fps", "60", "--path", inv.project, "-s", "res://tests/run_tests.gd"],
        {},
        TIMEOUT_MS * 3,
      );
      const r = parseTestOutput(run.output);
      if (!r.finished) {
        const why = run.timedOut ? "tests timed out" : `tests did not finish (godot exit ${run.code})`;
        throw new CommandError("tests-crashed", why, lastLines(run.output));
      }
      const passed = r.results.filter((t) => t.ok).length;
      const failed = r.results.length - passed;
      if (inv.json) return printJson({ passed, failed, results: r.results, failures: r.failures }), failed ? 1 : 0;
      const lines = [...r.results.map((t) => t.line), ...r.failures];
      if (failed === 0 && r.failures.length === 0) {
        printOk(inv, { passed, failed }, lines);
        return 0;
      }
      console.log(lines.join("\n"));
      console.error(`ERR test-failures ${kv({ passed, failed })}`);
      return 1;
    },
  },
];

function absolute(path: string): string {
  return path.startsWith("/") ? path : `${Deno.cwd()}/${path}`;
}

export interface TestOutput {
  finished: boolean;
  results: { name: string; ok: boolean; line: string }[];
  failures: string[];
}

/** Picks run_tests.gd's `ok   <test>` / `FAIL <test>` lines and `<test>: <message>` failures. */
export function parseTestOutput(output: string): TestOutput {
  const lines = output.split("\n").map((l) => l.trimEnd());
  const results = lines.flatMap((line) => {
    const m = line.match(/^(ok|FAIL)\s+(\w+)$/);
    return m ? [{ name: m[2], ok: m[1] === "ok", line }] : [];
  });
  const names = results.map((t) => t.name);
  const failures = lines.filter((l) => names.some((n) => l.startsWith(`${n}: `)));
  return { finished: lines.some((l) => /^\d+ failure\(s\)$/.test(l)), results, failures };
}
