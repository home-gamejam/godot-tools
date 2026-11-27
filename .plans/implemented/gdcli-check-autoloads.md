# gdcli-check-autoloads: `check` works on projects with autoloads

## Checklist

- [x] `check` resolves the project's autoload names: a script that names one parses clean
- [x] Fixture: an autoload and a script that uses it
- [x] Tests: clean project with an autoload reports `errors=0`; a real error in a script that also names an autoload is still reported with its file and line
- [x] README and skill: drop the "doesn't load autoloads" caveats
- [x] Verify on handheld-games' `games/mantle-godot` (many autoloads): `gdcli check` reports `errors=0`

## Goal

`gdcli check` runs `godot --headless --check-only -s <file>` per file. That doesn't
register the project's autoloads, so every script that names one (`GameInput.inject`,
`Save.load()`) fails with `Identifier not found: <Autoload>`. On a project built around
autoloads, `check` is unusable. Found on mantle-godot (2026-11-21).

## Existing touchpoints

- `gdcli/commands/check.ts`: file collection, `checkFile`, `parseScriptErrors`, output.
- `gdcli/addon/agent_bridge/`: available if the check moves into editor context.
- `fixtures/platformer/project.godot`: has no `[autoload]` section today; add one.
- `gdcli/tests/core_test.ts`: the existing `check` tests (clean project, broken
  `enemies/bullet.gd`).

## Contracts

The command's surface doesn't change: `check [<path>...]`, the same default file set,
`error res://x.gd:N: <message>` lines, `OK checked=<n> errors=<n>`, or `ERR script-errors
checked=<n> errors=<n>` and exit 1.

- Autoloads are those in `project.godot`'s `[autoload]`, read through Godot (the CLI
  doesn't parse `project.godot`; `project info` already reports them).
- An autoload script with its own parse error is reported like any other file.
- `check` stays faster than one editor launch per file: files may be checked in one Godot
  process.

Approaches that satisfy this (pick by what Godot 4.7 actually does; verify first):
checking in the headless editor through the bridge (the editor registers autoload
globals), or a runner script that adds the autoloads before loading each script.

## Concept boundaries

- **Autoload** (`[autoload]` in `project.godot`, a global name for a node) vs **global
  class** (`class_name`, already resolved). Both must resolve.

## Validation

- `deno test -A gdcli/tests/core_test.ts` passes with the new tests.
- From `/workspaces/games/handheld-games/games/mantle-godot`: `gdcli check` prints
  `OK ... errors=0`, and a deliberate typo in one script is reported at its line.

## .gitignore

Nothing new.

## Outcome (2026-11-27)

Checking moved into the headless editor: a new bridge command `check.scripts` compiles
each file from its source (a fresh `GDScript`, `set_path_cache` so the editor's cached
copy is untouched) and collects errors through an `OS.add_logger` `Logger`. The editor
registers autoload names without running them (non-`@tool` autoloads aren't
instantiated), so no game code runs. A runner script (`-s`, `extends SceneTree`) also
resolved them, but only by instantiating the autoloads (their `_ready` runs), and an
autoload with its own error would have cascaded `Identifier not found` into its users.
`BRIDGE_VERSION` 1 → 2. mantle-godot: `OK checked=65 errors=0` (was 50 errors), ~10 s.
