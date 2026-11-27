# godot-tools

Tools for agent game development in Godot 4, shared by every Godot project. Each tool has
its own folder, README and skill; they share the test fixtures and the plans.

## Tools

| Tool | What it is |
|---|---|
| [`gdcli`](gdcli/README.md) | CLI for reading and editing a Godot project through Godot itself (scenes, tile maps, project settings, sprites and tile data from art) and for running scenes with scripted input and screenshots. Comes with an editor plugin each project carries a copy of. |

Users so far: `/workspaces/games/space-platformer-2`, and `games/mantle-godot/` in
`/workspaces/games/handheld-games`.

## Layout

- `<tool>/`: one folder per tool, with its own `README.md` (what it does, how a project
  uses it, how to test it).
- `fixtures/<name>/`: Godot projects that tools' tests run against, never a real game.
  `fixtures/platformer/` is a copy of space-platformer-2's game (`level1.tscn`, `Player`,
  `Drone`, a corner-terrain tileset and its Aseprite art). Tests copy a fixture to a temp
  dir; a fixture's `.godot/` import cache is made on the first run and gitignored.
- `skills/<tool>/`: each tool's agent skill (`SKILL.md`). A project's devcontainer mounts
  it (and this repo) through `devc config`; see `gdcli/README.md` "Using it in a project".
- `.plans/`: what's built and what's next, for every tool (`plan.md`). Plan files are
  named `<tool>-<topic>.md`.

## Needs

`godot` 4.7 and `deno` on PATH; a display for rendered runs (`xvfb-ensure` in the
devcontainers). Each tool's README lists anything else.
