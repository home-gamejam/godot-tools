// `project info|inputs|layers` — read-only views of ProjectSettings via the bridge.

import { callBridge } from "../bridge.ts";
import type { Command } from "../cli.ts";
import { printJson, printOk } from "../output.ts";

interface Info {
  name: string;
  main_scene: string;
  godot: string;
  renderer: string;
  autoloads: { name: string; path: string }[];
  plugins: string[];
}

interface Action {
  action: string;
  deadzone: number;
  events: string[];
}

interface Layer {
  layer: number;
  name: string;
  bit: number;
}

export const projectCommands: Command[] = [
  {
    path: ["project", "info"],
    usage: "project info",
    summary: "name, main scene, Godot version, renderer, autoloads, plugins",
    positionals: { min: 0, max: 0 },
    async run(inv) {
      const r = (await callBridge(inv.project, "project.info", {})) as Info;
      if (inv.json) return printJson(r), 0;
      printOk(inv, { name: r.name, main_scene: r.main_scene, godot: r.godot, renderer: r.renderer }, [
        ...r.autoloads.map((a) => `autoload ${a.name} ${a.path}`),
        ...r.plugins.map((p) => `plugin ${p}`),
      ]);
      return 0;
    },
  },
  {
    path: ["project", "inputs"],
    usage: "project inputs",
    summary: "input actions and their events",
    positionals: { min: 0, max: 0 },
    async run(inv) {
      const r = (await callBridge(inv.project, "project.inputs", {})) as Action[];
      if (inv.json) return printJson(r), 0;
      printOk(
        inv,
        { actions: r.length },
        r.map((a) => `${a.action} deadzone=${a.deadzone} events=${a.events.join(", ")}`),
      );
      return 0;
    },
  },
  {
    path: ["project", "layers"],
    usage: "project layers",
    summary: "named 2D physics layers",
    positionals: { min: 0, max: 0 },
    async run(inv) {
      const r = (await callBridge(inv.project, "project.layers", {})) as Layer[];
      if (inv.json) return printJson(r), 0;
      printOk(
        inv,
        { layers: r.length },
        r.map((l) => `${l.layer} ${l.name} bit=${l.bit}`),
      );
      return 0;
    },
  },
];
