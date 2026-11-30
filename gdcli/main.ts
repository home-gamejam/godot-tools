// gdcli entry point: parse args, dispatch, print, exit.
// Godot does all parsing and saving of Godot's formats; this CLI sends requests and formats
// answers (it reads PNGs and its own text formats itself: png.ts, sprite_text.ts, tile_table.ts).

import { BRIDGE_VERSION, findProject } from "./bridge.ts";
import { type Command, groupOf, parse, usageAll, usageGroup } from "./cli.ts";
import { addonCommands } from "./commands/addon.ts";
import { checkCommands } from "./commands/check.ts";
import { imageCommands } from "./commands/image.ts";
import { projectCommands } from "./commands/project.ts";
import { runCommands } from "./commands/run.ts";
import { sceneCommands } from "./commands/scene.ts";
import { spriteCommands } from "./commands/sprite.ts";
import { tilemapCommands } from "./commands/tilemap.ts";
import { tilesetCommands } from "./commands/tileset.ts";
import { CommandError, EXIT_ERROR, EXIT_USAGE, UsageError } from "./output.ts";
import { GDCLI_VERSION } from "./version.ts";

export const COMMANDS: Command[] = [
  ...projectCommands,
  ...sceneCommands,
  ...checkCommands,
  ...runCommands,
  ...spriteCommands,
  ...tilesetCommands,
  ...tilemapCommands,
  ...imageCommands,
  ...addonCommands,
];

export async function main(argv: string[]): Promise<number> {
  if (argv.length === 1 && argv[0] === "--version") {
    console.log(`gdcli ${GDCLI_VERSION} bridge=${BRIDGE_VERSION}`);
    return 0;
  }
  if (argv.length === 0 || argv[0] === "--help" || argv[0] === "help") {
    (argv.length ? console.log : console.error)(usageAll(COMMANDS));
    return argv.length ? 0 : EXIT_USAGE;
  }
  const group = groupOf(COMMANDS, argv);
  if (group) {
    const help = argv.includes("--help");
    (help ? console.log : console.error)(usageGroup(COMMANDS, group));
    return help ? 0 : EXIT_USAGE;
  }
  try {
    const p = parse(COMMANDS, argv);
    if (p.flags.help) {
      console.log(`usage: gdcli ${p.command.usage}\n  ${p.command.summary}`);
      return 0;
    }
    const project = p.command.projectOptional ? optionalProject() : findProject();
    return await p.command.run({ ...p, project });
  } catch (e) {
    if (e instanceof UsageError) {
      console.error(`ERR usage ${e.message}`);
      if (e.usage) console.error(e.usage.includes("\n") ? e.usage : `usage: gdcli ${e.usage}`);
      return EXIT_USAGE;
    }
    if (e instanceof CommandError) {
      console.error(`ERR ${e.code} ${e.message}`);
      for (const line of e.detail) console.error(line);
      return e.exit;
    }
    console.error(`ERR internal ${(e as Error).stack ?? e}`);
    return EXIT_ERROR;
  }
}

/** The project above the cwd, or "" when there is none. */
function optionalProject(): string {
  try {
    return findProject();
  } catch (e) {
    if (e instanceof CommandError && e.code === "no-project") return "";
    throw e;
  }
}

if (import.meta.main) {
  Deno.exit(await main(Deno.args));
}
