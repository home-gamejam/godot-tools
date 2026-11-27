// `scene tree|get|set|add|remove` — read and edit scenes through the editor bridge.

import { callBridge, resPath } from "../bridge.ts";
import { assignments, type Command } from "../cli.ts";
import { abbreviate, printJson, printOk, UsageError } from "../output.ts";

interface Prop {
  name: string;
  value: string;
}

interface TreeNode {
  path: string;
  name: string;
  depth: number;
  type: string;
  instance: string;
  props: Prop[];
}

const short = (p: string) => p.replace(/^res:\/\//, "");

export const sceneCommands: Command[] = [
  {
    path: ["scene", "tree"],
    usage: "scene tree <scene> [--resolved]",
    summary: "node tree as authored (or --resolved: instantiated, effective values)",
    positionals: { min: 1, max: 1 },
    flags: { resolved: "bool" },
    async run(inv) {
      const scene = resPath(inv.positionals[0]);
      const resolved = inv.flags.resolved === true;
      const nodes = (await callBridge(inv.project, "scene.tree", { scene, resolved })) as TreeNode[];
      if (inv.json) return printJson(nodes), 0;
      const records = nodes.map((n) => {
        const kind = n.instance ? `<${short(n.instance)}>` : n.type || "-";
        const props = n.props.map((p) => `${p.name}=${abbreviate(p.value)}`).join(" ");
        return [`${"  ".repeat(n.depth)}${n.name}`, kind, props].filter(Boolean).join("  ");
      });
      printOk(inv, { scene, nodes: nodes.length, view: resolved ? "resolved" : "authored" }, records);
      return 0;
    },
  },
  {
    path: ["scene", "get"],
    usage: "scene get <scene> <node> [<prop>] [--all]",
    summary: "stored property values (non-default; --all for every stored property)",
    positionals: { min: 2, max: 3 },
    flags: { all: "bool" },
    async run(inv) {
      const [s, node, prop] = inv.positionals;
      const r = (await callBridge(inv.project, "scene.get", {
        scene: resPath(s),
        node,
        prop: prop ?? "",
        all: inv.flags.all === true,
      })) as { node: string; values: Prop[] };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { node: r.node, props: r.values.length }, r.values.map((p) => `${p.name}=${p.value}`));
      return 0;
    },
  },
  {
    path: ["scene", "set"],
    usage: "scene set <scene> <node> <prop>=<value>...",
    summary: "set properties and save the scene",
    positionals: { min: 3, max: Infinity },
    async run(inv) {
      const [s, node, ...rest] = inv.positionals;
      const r = (await callBridge(inv.project, "scene.set", {
        scene: resPath(s),
        node,
        assignments: assignments(rest, this.usage),
      })) as { node: string; set: number; values: Prop[] };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { set: r.set }, r.values.map((p) => `${p.name}=${p.value}`));
      return 0;
    },
  },
  {
    path: ["scene", "add"],
    usage: "scene add <scene> <parent> --name <n> (--type <Class> | --instance <res://…>) [<prop>=<value>...]",
    summary: "add a node or scene instance and save",
    positionals: { min: 2, max: Infinity },
    flags: { name: "string", type: "string", instance: "string" },
    async run(inv) {
      const [s, parent, ...rest] = inv.positionals;
      const { name, type, instance } = inv.flags as Record<string, string | undefined>;
      if (!name) throw new UsageError("--name is required", this.usage);
      if (!type === !instance) throw new UsageError("give exactly one of --type or --instance", this.usage);
      const r = (await callBridge(inv.project, "scene.add", {
        scene: resPath(s),
        parent,
        name,
        type: type ?? "",
        instance: instance ? resPath(instance) : "",
        assignments: assignments(rest, this.usage),
      })) as { added: string; values: Prop[] };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { added: r.added }, r.values.map((p) => `${p.name}=${p.value}`));
      return 0;
    },
  },
  {
    path: ["scene", "remove"],
    usage: "scene remove <scene> <node>",
    summary: "remove a node (and its children) and save",
    positionals: { min: 2, max: 2 },
    async run(inv) {
      const [s, node] = inv.positionals;
      const r = (await callBridge(inv.project, "scene.remove", { scene: resPath(s), node })) as {
        removed: string;
      };
      if (inv.json) return printJson(r), 0;
      printOk(inv, { removed: r.removed });
      return 0;
    },
  },
];
