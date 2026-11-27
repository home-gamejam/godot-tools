// `addon install|sync|status` — manage a project's copy of the editor plugin
// (`addons/agent_bridge/`). None of these launch Godot.
//
// The source is the addon beside this module (`../addon/agent_bridge/`), never the current
// directory, so it works from a checkout and from a compiled binary that includes it.
// Files are compared byte for byte. A project's `.uid` files are kept as they are while
// the file they belong to is still part of the addon (Godot regenerates missing ones, and
// changing them would churn the project's history).

import { ADDON_RES, BRIDGE_VERSION, projectBridgeVersion } from "../bridge.ts";
import type { Command, Invocation } from "../cli.ts";
import { CommandError, printJson, printOk } from "../output.ts";

const SOURCE = new URL("../addon/agent_bridge/", import.meta.url);
const PLUGIN_CFG = `${ADDON_RES}/plugin.cfg`;

type Change = { kind: "added" | "changed" | "removed"; path: string };

/** Relative paths of every file under `dir`, sorted; empty when `dir` is absent. */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let entries: Deno.DirEntry[];
    try {
      entries = [...Deno.readDirSync(rel ? `${dir}/${rel}` : dir)];
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) return;
      throw e;
    }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory) walk(path);
      else out.push(path);
    }
  };
  walk("");
  return out.sort();
}

function sourceDir(): string {
  return decodeURIComponent(SOURCE.pathname).replace(/\/$/, "");
}

function targetDir(project: string): string {
  return `${project}/addons/agent_bridge`;
}

function sameBytes(a: string, b: string): boolean {
  const x = Deno.readFileSync(a), y = Deno.readFileSync(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** What `sync` would change in the project's copy, in path order. */
function diff(project: string): Change[] {
  const src = sourceDir(), dst = targetDir(project);
  const ours = listFiles(src), theirs = new Set(listFiles(dst));
  const ourSet = new Set(ours);
  const changes: Change[] = [];
  for (const f of ours) {
    if (!theirs.has(f)) changes.push({ kind: "added", path: f });
    else if (!f.endsWith(".uid") && !sameBytes(`${src}/${f}`, `${dst}/${f}`)) {
      changes.push({ kind: "changed", path: f });
    }
  }
  for (const f of theirs) {
    if (ourSet.has(f)) continue;
    if (f.endsWith(".uid") && ourSet.has(f.slice(0, -".uid".length))) continue;
    changes.push({ kind: "removed", path: f });
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

function apply(project: string, changes: Change[]): void {
  const src = sourceDir(), dst = targetDir(project);
  for (const c of changes) {
    const to = `${dst}/${c.path}`;
    if (c.kind === "removed") {
      Deno.removeSync(to);
      continue;
    }
    Deno.mkdirSync(to.replace(/\/[^/]*$/, ""), { recursive: true });
    Deno.copyFileSync(`${src}/${c.path}`, to);
  }
  pruneEmptyDirs(dst);
}

function pruneEmptyDirs(dir: string): void {
  for (const e of Deno.readDirSync(dir)) {
    if (!e.isDirectory) continue;
    const sub = `${dir}/${e.name}`;
    pruneEmptyDirs(sub);
    if ([...Deno.readDirSync(sub)].length === 0) Deno.removeSync(sub);
  }
}

const record = (c: Change) => `${c.kind} ${ADDON_RES}/${c.path}`;

/**
 * Adds the plugin to `[editor_plugins] enabled=PackedStringArray(...)` in project.godot,
 * creating the section or key when absent and leaving every other byte alone (Godot's
 * ProjectSettings.save() would rewrite the file). Returns false if it was already there.
 */
export function enablePlugin(text: string): { text: string; changed: boolean } {
  const entry = JSON.stringify(PLUGIN_CFG);
  const lines = text.split("\n");
  const header = lines.findIndex((l) => l.trim() === "[editor_plugins]");
  if (header < 0) {
    const sep = text === "" || text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
    return { text: `${text}${sep}[editor_plugins]\n\nenabled=PackedStringArray(${entry})\n`, changed: true };
  }
  let end = lines.findIndex((l, i) => i > header && /^\s*\[/.test(l));
  if (end < 0) end = lines.length;
  for (let i = header + 1; i < end; i++) {
    const m = lines[i].match(/^(\s*enabled\s*=\s*PackedStringArray\()(.*)(\)\s*)$/);
    if (!m) continue;
    if (m[2].includes(entry)) return { text, changed: false };
    lines[i] = `${m[1]}${m[2].trim() ? `${m[2]}, ` : ""}${entry}${m[3]}`;
    return { text: lines.join("\n"), changed: true };
  }
  // Section without the key: add it after the header (and its blank line, if any).
  const at = lines[header + 1]?.trim() === "" ? header + 2 : header + 1;
  lines.splice(at, 0, `enabled=PackedStringArray(${entry})`);
  return { text: lines.join("\n"), changed: true };
}

function versionText(v: number | null): string {
  return v === null ? "none" : String(v);
}

function summary(inv: Invocation, head: Record<string, string | number | boolean>, changes: Change[]) {
  if (inv.json) printJson({ ...head, changes });
  else printOk(inv, head, changes.map(record));
}

export const addonCommands: Command[] = [
  {
    path: ["addon", "install"],
    usage: "addon install",
    summary: "copy gdcli's editor plugin into addons/agent_bridge/ and enable it in project.godot",
    positionals: { min: 0, max: 0 },
    run(inv) {
      const dst = targetDir(inv.project);
      if (listFiles(dst).length) {
        throw new CommandError("addon-exists", `${ADDON_RES} already exists; run: gdcli addon sync`);
      }
      apply(inv.project, diff(inv.project));
      const godot = `${inv.project}/project.godot`;
      const r = enablePlugin(Deno.readTextFileSync(godot));
      if (r.changed) Deno.writeTextFileSync(godot, r.text);
      const head = { installed: ADDON_RES, version: BRIDGE_VERSION, enabled: r.changed ? "true" : "already" };
      if (inv.json) printJson(head);
      else printOk(inv, head);
      return Promise.resolve(0);
    },
  },
  {
    path: ["addon", "sync"],
    usage: "addon sync",
    summary: "make addons/agent_bridge/ match gdcli's copy (files added, changed, removed; .uid files kept)",
    positionals: { min: 0, max: 0 },
    run(inv) {
      if (!listFiles(targetDir(inv.project)).length) {
        throw new CommandError("no-addon", `no ${ADDON_RES} in this project; run: gdcli addon install`);
      }
      const old = projectBridgeVersion(inv.project);
      const changes = diff(inv.project);
      apply(inv.project, changes);
      summary(inv, { version: `${versionText(old)}->${BRIDGE_VERSION}`, changed: changes.length }, changes);
      return Promise.resolve(0);
    },
  },
  {
    path: ["addon", "status"],
    usage: "addon status",
    summary: "compare addons/agent_bridge/ with gdcli's copy without writing; exit 1 when not current",
    positionals: { min: 0, max: 0 },
    run(inv) {
      const changes = diff(inv.project);
      const current = changes.length === 0;
      summary(inv, {
        version: versionText(projectBridgeVersion(inv.project)),
        gdcli: BRIDGE_VERSION,
        current,
      }, changes);
      return Promise.resolve(current ? 0 : 1);
    },
  },
];
