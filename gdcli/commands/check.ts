// `check [<path>...]` — parse-check GDScript files with `godot --check-only`.
// Needs no editor: one `godot --headless --check-only -s <file>` per file.

import { lastLines, resPath, runGodot } from "../bridge.ts";
import type { Command } from "../cli.ts";
import { CommandError, printJson, printOk, truncate } from "../output.ts";

export interface ScriptError {
  path: string;
  line: number;
  message: string;
}

const CONCURRENCY = 4;

/** Every .gd file under `dir` (absolute), skipping hidden dirs and, at the top level, addons/. */
function walk(root: string, dir: string, skipAddons: boolean, out: string[]): void {
  for (const e of [...Deno.readDirSync(dir)].sort((a, b) => a.name.localeCompare(b.name))) {
    const full = `${dir}/${e.name}`;
    if (e.isDirectory) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      if (skipAddons && dir === root && e.name === "addons") continue;
      walk(root, full, skipAddons, out);
    } else if (e.isFile && e.name.endsWith(".gd")) {
      out.push(full);
    }
  }
}

function collect(project: string, paths: string[]): string[] {
  const files: string[] = [];
  if (paths.length === 0) {
    walk(project, project, true, files);
    return files;
  }
  for (const p of paths) {
    const full = `${project}/${resPath(p).slice("res://".length)}`.replace(/\/$/, "");
    let stat: Deno.FileInfo;
    try {
      stat = Deno.statSync(full);
    } catch {
      throw new CommandError("not-found", `no such file or directory: ${resPath(p)}`);
    }
    if (stat.isDirectory) walk(full, full, false, files);
    else if (full.endsWith(".gd")) files.push(full);
    else throw new CommandError("not-a-script", `${resPath(p)} is not a .gd file`);
  }
  return [...new Set(files)];
}

/** Turns Godot's `SCRIPT ERROR: ...` / `at: GDScript::reload (res://x.gd:N)` pairs into records. */
export function parseScriptErrors(output: string): ScriptError[] {
  const lines = output.split("\n");
  const errors: ScriptError[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/SCRIPT ERROR: (?:Parse Error: |Compile Error: )?(.*)$/);
    if (!m) continue;
    const at = (lines[i + 1] ?? "").match(/at: .*\((res:\/\/.+):(\d+)\)/);
    if (!at) continue;
    errors.push({ path: at[1], line: Number(at[2]), message: m[1].trim() });
  }
  // "Failed to compile depended scripts" only echoes an error reported elsewhere.
  const real = errors.filter((e) => !/Failed to compile depended scripts/.test(e.message));
  return real.length ? real : errors;
}

async function checkFile(project: string, file: string): Promise<ScriptError[]> {
  const res = "res://" + file.slice(project.length + 1);
  const run = await runGodot(["--headless", "--path", project, "--check-only", "-s", res]);
  const errors = parseScriptErrors(run.output);
  if (run.code !== 0 && errors.length === 0) {
    const tail = lastLines(run.output, 1)[0]?.trim() ?? "";
    errors.push({ path: res, line: 0, message: `check failed (godot exit ${run.code}) ${tail}`.trim() });
  }
  return errors;
}

export const checkCommands: Command[] = [
  {
    path: ["check"],
    usage: "check [<path>...]",
    summary: "parse-check .gd files (default: all, excluding addons/)",
    positionals: { min: 0, max: Infinity },
    async run(inv) {
      const files = collect(inv.project, inv.positionals);
      const results: ScriptError[][] = new Array(files.length);
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, files.length) }, async () => {
          while (next < files.length) {
            const i = next++;
            results[i] = await checkFile(inv.project, files[i]);
          }
        }),
      );
      const seen = new Set<string>();
      const errors = results.flat().filter((e) => {
        const key = `${e.path}:${e.line}:${e.message}`;
        return seen.has(key) ? false : (seen.add(key), true);
      });
      if (inv.json) {
        printJson({ checked: files.length, errors });
      } else if (errors.length === 0) {
        printOk(inv, { checked: files.length, errors: 0 });
      } else {
        console.log(truncate(errors.map((e) => `error ${e.path}:${e.line}: ${e.message}`), inv.limit).join("\n"));
        console.error(`ERR script-errors checked=${files.length} errors=${errors.length}`);
      }
      return errors.length ? 1 : 0;
    },
  },
];
