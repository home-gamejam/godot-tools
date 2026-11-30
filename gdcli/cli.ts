// Command registry and argument parsing. Later gdcli plans register more commands here.

import { Output, UsageError } from "./output.ts";

/** "list" flags may repeat; their values accumulate in order. */
export type FlagKind = "bool" | "string" | "list";
export type FlagValue = string | boolean | string[];

export interface Invocation extends Output {
  project: string;
  command: Command;
  positionals: string[];
  flags: Record<string, FlagValue>;
}

export interface Command {
  /** e.g. ["scene", "tree"], or ["check"] for a group without subcommands. */
  path: string[];
  usage: string;
  summary: string;
  positionals: { min: number; max: number };
  flags?: Record<string, FlagKind>;
  /** True when the command also runs with no project.godot above the cwd (`project` is then ""). */
  projectOptional?: boolean;
  run(inv: Invocation): Promise<number>;
}

const GLOBAL_FLAGS: Record<string, FlagKind> = { json: "bool", limit: "string", help: "bool" };

export interface Parsed {
  command: Command;
  positionals: string[];
  flags: Record<string, FlagValue>;
  json: boolean;
  limit: number;
}

/** Resolves argv to a command and its arguments; throws UsageError when malformed. */
export function parse(commands: Command[], argv: string[]): Parsed {
  const words = argv.filter((a) => !a.startsWith("-"));
  const command = commands
    .filter((c) => c.path.every((p, i) => words[i] === p))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (!command) {
    const known = words.slice(0, 2).join(" ");
    const group = commands.some((c) => c.path.length > 1 && c.path[0] === words[0]);
    const usage = group ? usageGroup(commands, words[0]) : usageAll(commands);
    throw new UsageError(known ? `unknown command: ${known}` : "missing command", usage);
  }
  // Drop the command words (first occurrences, in order) and parse the rest.
  const rest = [...argv];
  for (const p of command.path) rest.splice(rest.indexOf(p), 1);

  const spec = { ...GLOBAL_FLAGS, ...(command.flags ?? {}) };
  const positionals: string[] = [];
  const flags: Record<string, FlagValue> = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--") {
      positionals.push(...rest.slice(i + 1));
      break;
    }
    if (!arg.startsWith("--") || arg === "-") {
      if (arg.startsWith("-") && arg !== "-" && !/^-\d/.test(arg)) {
        throw new UsageError(`unknown flag: ${arg}`, command.usage);
      }
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.slice(2, eq < 0 ? undefined : eq);
    const kind = spec[name];
    if (!kind) throw new UsageError(`unknown flag: --${name}`, command.usage);
    if (kind === "bool") {
      if (eq >= 0) throw new UsageError(`--${name} takes no value`, command.usage);
      flags[name] = true;
    } else {
      const value = eq >= 0 ? arg.slice(eq + 1) : rest[++i];
      if (value === undefined) throw new UsageError(`--${name} needs a value`, command.usage);
      if (kind === "list") flags[name] = [...((flags[name] as string[] | undefined) ?? []), value];
      else flags[name] = value;
    }
  }
  if (!flags.help) {
    const { min, max } = command.positionals;
    if (positionals.length < min) throw new UsageError("missing argument", command.usage);
    if (positionals.length > max) {
      throw new UsageError(`unexpected argument: ${positionals[max]}`, command.usage);
    }
  }
  let limit = 200;
  if (flags.limit !== undefined) {
    limit = Number(flags.limit);
    if (!Number.isInteger(limit) || limit < 0) {
      throw new UsageError("--limit must be a non-negative integer", command.usage);
    }
  }
  return { command, positionals, flags, json: flags.json === true, limit };
}

function usageLines(commands: Command[]): string[] {
  return commands.flatMap((c) => [`  ${c.usage}`, `      ${c.summary}`]);
}

/**
 * The group named by `argv` when it names a group with subcommands but none of them
 * (`gdcli scene`, `gdcli scene --help`); otherwise undefined.
 */
export function groupOf(commands: Command[], argv: string[]): string | undefined {
  const words = argv.filter((a) => !a.startsWith("-"));
  if (words.length !== 1) return undefined;
  return commands.some((c) => c.path.length > 1 && c.path[0] === words[0]) ? words[0] : undefined;
}

export function usageGroup(commands: Command[], group: string): string {
  return [
    `usage: gdcli ${group} <command> [args] [--json] [--limit N]`,
    "",
    ...usageLines(commands.filter((c) => c.path[0] === group)),
  ].join("\n");
}

export function usageAll(commands: Command[]): string {
  const lines = usageLines(commands);
  return [
    "usage: gdcli <group> <command> [args] [--json] [--limit N]",
    "",
    ...lines,
    "",
    "Values use Godot literal syntax: Vector2(1, 2), \"text\", 5, true, NodePath(\"../X\").",
    "gdcli --version prints the CLI's version and the addon protocol (bridge=) it expects.",
  ].join("\n");
}

/** Splits `prop=value` assignment arguments. */
export function assignments(args: string[], usage: string): { prop: string; value: string }[] {
  return args.map((a) => {
    const eq = a.indexOf("=");
    if (eq <= 0) throw new UsageError(`expected <prop>=<value>, got: ${a}`, usage);
    return { prop: a.slice(0, eq), value: a.slice(eq + 1) };
  });
}
