// `gdcli.json`: a project's gdcli config, beside `project.godot` (gdcli's own file, not
// Godot's; plain JSON). Today it names the project's test suites:
//
//   {"tests": {"<suite>": {"script": "res://…" | "scene": "res://…", "args": [...],
//                          "env": {...}, "timeout": 360, "rendered": false,
//                          "realtime": false}}}
//
// No file means one suite, `default`: `res://tests/run_tests.gd`.

import { CommandError } from "./output.ts";

export const CONFIG_FILE = "gdcli.json";
export const DEFAULT_TIMEOUT_S = 360;

/** One suite: one Godot launch. */
export interface Suite {
  name: string;
  script?: string;
  scene?: string;
  args: string[];
  env: Record<string, string>;
  timeout: number;
  rendered: boolean;
  /** true: no `--fixed-fps 60`; Godot runs in real time. */
  realtime: boolean;
}

export const DEFAULT_SUITES: Suite[] = [{
  name: "default",
  script: "res://tests/run_tests.gd",
  args: [],
  env: {},
  timeout: DEFAULT_TIMEOUT_S,
  rendered: false,
  realtime: false,
}];

const TOP_KEYS = new Set(["tests"]);
const SUITE_KEYS = new Set(["script", "scene", "args", "env", "timeout", "rendered", "realtime"]);

function bad(what: string): CommandError {
  return new CommandError("bad-config", `${CONFIG_FILE}: ${what}`);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Reads `<project>/gdcli.json`; undefined when there is none. Throws `bad-config`. */
export function readConfig(project: string): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = Deno.readTextFileSync(`${project}/${CONFIG_FILE}`);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return undefined;
    throw bad(`cannot read: ${(e as Error).message}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw bad(`not JSON: ${(e as Error).message}`);
  }
  if (!isObject(value)) throw bad("not a JSON object");
  for (const key of Object.keys(value)) {
    if (!TOP_KEYS.has(key)) throw bad(`unknown key "${key}"`);
  }
  return value;
}

/** The project's suites in the file's order (`DEFAULT_SUITES` without a file or `tests`). */
export function loadSuites(project: string): Suite[] {
  const config = readConfig(project);
  if (config?.tests === undefined) return DEFAULT_SUITES;
  const tests = config.tests;
  if (!isObject(tests)) throw bad(`"tests" is not an object`);
  if (Object.keys(tests).length === 0) throw bad(`"tests" names no suites`);
  return Object.entries(tests).map(([name, raw]) => parseSuite(name, raw));
}

function parseSuite(name: string, raw: unknown): Suite {
  const at = `suite "${name}"`;
  if (!/^[a-z0-9-]+$/.test(name)) throw bad(`${at}: names are [a-z0-9-]+`);
  if (!isObject(raw)) throw bad(`${at} is not an object`);
  for (const key of Object.keys(raw)) {
    if (!SUITE_KEYS.has(key)) throw bad(`${at}: unknown key "${key}"`);
  }
  const { script, scene, args, env, timeout, rendered, realtime } = raw;
  if ((script === undefined) === (scene === undefined)) {
    throw bad(`${at}: needs exactly one of "script" / "scene"`);
  }
  for (const [key, v] of [["script", script], ["scene", scene]] as const) {
    if (v !== undefined && (typeof v !== "string" || v === "")) throw bad(`${at}: "${key}" is not a path`);
  }
  if (args !== undefined && !(Array.isArray(args) && args.every((a) => typeof a === "string"))) {
    throw bad(`${at}: "args" is not a list of strings`);
  }
  if (env !== undefined && !(isObject(env) && Object.values(env).every((v) => typeof v === "string"))) {
    throw bad(`${at}: "env" is not an object of strings`);
  }
  if (timeout !== undefined && !(typeof timeout === "number" && timeout > 0)) {
    throw bad(`${at}: "timeout" is not a positive number of seconds`);
  }
  for (const [key, v] of [["rendered", rendered], ["realtime", realtime]] as const) {
    if (v !== undefined && typeof v !== "boolean") throw bad(`${at}: "${key}" is not true or false`);
  }
  return {
    name,
    script: script as string | undefined,
    scene: scene as string | undefined,
    args: (args as string[] | undefined) ?? [],
    env: (env as Record<string, string> | undefined) ?? {},
    timeout: (timeout as number | undefined) ?? DEFAULT_TIMEOUT_S,
    rendered: (rendered as boolean | undefined) ?? false,
    realtime: (realtime as boolean | undefined) ?? false,
  };
}
