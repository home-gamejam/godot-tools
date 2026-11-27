// `check [<path>...]` — compile GDScript files in one headless editor (`check.scripts`),
// where the project's autoload names and global classes are registered.

import { callBridge, resPath } from "../bridge.ts";
import type { Command } from "../cli.ts";
import { CommandError, printJson, printOk, truncate } from "../output.ts";

export interface ScriptError {
  path: string;
  line: number;
  message: string;
}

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

/** Drops Godot's "Parse Error: " prefix, duplicates, and echoes of an error reported elsewhere. */
export function cleanErrors(raw: ScriptError[]): ScriptError[] {
  const seen = new Set<string>();
  const errors = raw
    .map((e) => ({ ...e, message: e.message.replace(/^(?:Parse Error|Compile Error): /, "").trim() }))
    .filter((e) => {
      const key = `${e.path}:${e.line}:${e.message}`;
      return seen.has(key) ? false : (seen.add(key), true);
    });
  // "Failed to compile depended scripts" only echoes an error reported elsewhere.
  const real = errors.filter((e) => !/Failed to compile depended scripts/.test(e.message));
  return real.length ? real : errors;
}

export const checkCommands: Command[] = [
  {
    path: ["check"],
    usage: "check [<path>...]",
    summary: "compile .gd files with autoloads resolved (default: all, excluding addons/)",
    positionals: { min: 0, max: Infinity },
    async run(inv) {
      const files = collect(inv.project, inv.positionals);
      const paths = files.map((f) => "res://" + f.slice(inv.project.length + 1));
      const result = paths.length
        ? await callBridge(inv.project, "check.scripts", { paths }) as { errors: ScriptError[] }
        : { errors: [] };
      const errors = cleanErrors(result.errors);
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
