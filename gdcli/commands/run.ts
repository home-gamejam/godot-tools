// `run`, `shot`, `test` — run a scene with scripted input through the runtime runner
// (addon/agent_bridge/runtime_runner.gd, a `-s` script: reads only, never saves), and
// run the project's test suites (`gdcli.json`, config.ts).
//
// Headless unless screenshots are requested; rendered mode uses the persistent virtual
// display from `xvfb-ensure` and never passes --headless (it forces the dummy renderer).

import { exchange, lastLines, resPath, runGodot, TIMEOUT_MS } from "../bridge.ts";
import type { Command, Invocation } from "../cli.ts";
import { loadSuites, type Suite } from "../config.ts";
import { CommandError, kv, printJson, printOk, table, UsageError } from "../output.ts";
import { parseRect, type Rect, renderSolid } from "./tilemap.ts";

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

/** `run --solid`: the physics space after the last frame, per cell of a TileMapLayer. */
export interface SolidGrid {
  rect: Rect;
  /** "all" or the layer numbers, "1,5". */
  mask: string;
  cells: { cell: [number, number]; solid: "full" | "partial" | "none" }[];
}

export interface SolidRequest {
  node: string;
  rect?: Rect;
  /** Physics layer numbers or names; empty = every layer. */
  mask: string[];
}

interface RunResult {
  frames_run: number;
  stopped_by: "frames" | "stop_when";
  samples: Sample[];
  evals: Eval[];
  shots: { frame: number; path: string }[];
  solid?: SolidGrid;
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
  solid?: SolidRequest;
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

/** Parses `--solid <node>[@x,y,w,h]` and `--mask <layer>[,<layer>…]`. */
export function parseSolid(spec: string, mask: string | undefined, usage?: string): SolidRequest {
  const at = spec.lastIndexOf("@");
  const node = (at < 0 ? spec : spec.slice(0, at)).trim();
  if (!node) throw new UsageError(`bad --solid "${spec}" (expected <node>[@x,y,w,h])`, usage);
  const req: SolidRequest = { node, mask: [] };
  if (at >= 0) req.rect = parseRect(spec.slice(at + 1), usage);
  if (mask !== undefined) {
    req.mask = mask.split(",").map((m) => m.trim());
    if (req.mask.some((m) => !m)) throw new UsageError(`bad --mask "${mask}" (expected <layer>[,<layer>…])`, usage);
  }
  return req;
}

/** `run --solid`'s records: header, grid rows, counts. */
export function solidLines(g: SolidGrid): string[] {
  const count = (s: string) => g.cells.filter((c) => c.solid === s).length;
  const [x, y, w, h] = g.rect;
  return [
    `solid ${kv({ origin: `${x},${y}`, size: `${w}x${h}`, mask: g.mask })}`,
    ...renderSolid(g.rect, g.cells).slice(1),
    `solid ${kv({ full: count("full"), partial: count("partial"), none: count("none") })}`,
  ];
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
      "[--debug-collisions] [--out <dir>] [--solid <layer node>[@x,y,w,h] [--mask <layers>]]",
    summary: "run a scene with scripted input; sample values, eval expressions, save frames, read collision",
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
      solid: "string",
      mask: "string",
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

      if (typeof inv.flags.solid === "string") {
        req.solid = parseSolid(inv.flags.solid, inv.flags.mask as string | undefined, usage);
      } else if (inv.flags.mask !== undefined) {
        throw new UsageError("--mask needs --solid", usage);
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
      // The grid is already bounded (region-too-large), so it is never truncated.
      const out = r.solid ? { ...inv, limit: Math.max(inv.limit, records.length + r.solid.rect[3] + 2) } : inv;
      if (r.solid) records.push(...solidLines(r.solid));
      printOk(out, { frames: r.frames_run, stopped_by: r.stopped_by }, records);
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
    usage: "test [<suite>...]",
    summary: "run the project's test suites (gdcli.json; default: res://tests/run_tests.gd)",
    positionals: { min: 0, max: Infinity },
    async run(inv) {
      const all = loadSuites(inv.project);
      const suites = inv.positionals.map((name) => {
        const s = all.find((x) => x.name === name);
        if (!s) {
          throw new CommandError("unknown-suite", `${name} (suites: ${all.map((x) => x.name).join(", ")})`, [], 2);
        }
        return s;
      });
      const reports: SuiteReport[] = [];
      for (const suite of suites.length ? suites : all) reports.push(await runSuite(inv.project, suite));
      const failed = reports.filter((r) => !r.ok).length;
      if (inv.json) return printJson({ suites: reports }), failed ? 1 : 0;
      const lines = reports.flatMap(suiteLines);
      if (failed === 0) {
        printOk(inv, { suites: reports.length, passed: reports.length, failed }, lines);
        return 0;
      }
      console.log(lines.join("\n"));
      console.error(`ERR test-failures ${kv({ suites: reports.length, failed })}`);
      return 1;
    },
  },
];

function absolute(path: string): string {
  return path.startsWith("/") ? path : `${Deno.cwd()}/${path}`;
}

export interface SuiteReport {
  name: string;
  ok: boolean;
  /** Why a suite failed without a verdict of its own. */
  error?: "crashed" | "timed-out";
  passed?: number;
  failed?: number;
  results: { name: string; ok: boolean; line: string }[];
  failures: string[];
  /** The last lines of Godot's output, when a suite failed with no `FAIL` line to show. */
  tail?: string[];
}

/** The Godot command line for a suite (after the binary). */
export function suiteArgs(project: string, suite: Suite): string[] {
  const args = suite.rendered ? ["--rendering-driver", "opengl3", "--audio-driver", "Dummy"] : ["--headless"];
  if (!suite.realtime) args.push("--fixed-fps", "60");
  args.push("--path", project);
  if (suite.script !== undefined) args.push("-s", resPath(suite.script));
  else args.push(resPath(suite.scene!));
  if (suite.args.length) args.push("--", ...suite.args);
  return args;
}

/** Runs one suite: one Godot launch, judged by its `ok` / `FAIL` lines and exit code. */
export async function runSuite(project: string, suite: Suite): Promise<SuiteReport> {
  const env = { ...suite.env };
  if (suite.rendered) env.DISPLAY = await ensureDisplay();
  const run = await runGodot(suiteArgs(project, suite), env, suite.timeout * 1000);
  return judgeSuite(suite.name, run.output, run.code, run.timedOut);
}

/**
 * A suite passes when Godot exits 0 and printed no `FAIL` line. Lines but no
 * `N failure(s)` line and a non-zero exit is a crash.
 */
export function judgeSuite(name: string, output: string, code: number, timedOut = false): SuiteReport {
  const t = parseTestOutput(output);
  const report: SuiteReport = { name, ok: false, results: t.results, failures: t.failures };
  const lined = t.results.length > 0;
  if (lined) {
    report.passed = t.results.filter((r) => r.ok).length;
    report.failed = t.results.length - report.passed;
  }
  if (timedOut) report.error = "timed-out";
  else if (lined && !t.finished && code !== 0) report.error = "crashed";
  report.ok = !report.error && code === 0 && !report.failed;
  if (!report.ok && (report.error || !report.failed)) report.tail = lastLines(output);
  return report;
}

/** A suite's text output: its header line, its `ok` / `FAIL` lines, failures, the tail. */
export function suiteLines(r: SuiteReport): string[] {
  const verdict = r.ok ? "ok" : r.error ? `FAIL ${r.error}` : "FAIL";
  const counts = r.passed !== undefined ? ` ${kv({ passed: r.passed, failed: r.failed! })}` : "";
  return [`suite ${r.name} ${verdict}${counts}`, ...r.results.map((t) => t.line), ...r.failures, ...(r.tail ?? [])];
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
