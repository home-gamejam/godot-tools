# godot-tools

Command-line tools that let coding agents (Claude Code and the like) work on Godot 4
projects through Godot itself, instead of hand-editing `.tscn` files or writing throwaway
scripts. Each tool has its own folder, README and agent skill; they share the test
fixtures and the plans. MIT licensed.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh | sh
```

Installs every tool's standalone binary (no Deno needed; Linux and macOS, x86_64 and
arm64) into `~/.local/bin`, checksum-verified. Options go after `sh -s --`:
`--version <v>` pins a release, `--bin-dir <dir>` (or `$GODOT_TOOLS_BIN`) picks the
directory, tool names install only those. Running it again updates in place. Godot 4 itself
isn't installed: put `godot` on PATH or set `GODOT`.

- **Claude Code cloud sessions:** add the line to the environment's setup script (it runs
  as root before the session and is cached), with a bin dir on PATH:
  `curl -fsSL https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh | sh -s -- --bin-dir /usr/local/bin`.
  The default network access ("Limited", package managers allowed) reaches
  `raw.githubusercontent.com` and GitHub release downloads; the repo needn't be attached
  to the session.
- **The agent skill, everywhere:** upload `skills/godot-project-editing/SKILL.md` in the
  Claude app (Settings → Capabilities → Skills); it's the skill's only file, so no zip is
  needed (a skill with more files uploads as a zip whose root is its folder). Skills
  enabled on a claude.ai account load in its cloud sessions and in terminal sessions
  signed in to it, and the skill installs gdcli itself when it's missing, so a cloud
  session needs no setup script for gdcli. The uploaded copy doesn't follow the repo:
  re-upload when the skill changes. Skills aren't part of tool releases.
- **Devcontainers:** the same line in `postCreateCommand`, or mount a checkout and run
  `./install.sh --from-source` to link its tools (runs from source; needs `deno`).
- **Pinned files:** every release is at
  `https://github.com/home-gamejam/godot-tools/releases/download/<tool>-v<version>/`
  (`<tool>-<target>.gz`, `SHA256SUMS`, that release's `install.sh`);
  `<tool>-latest/` is the newest.

## Tools

| Tool | What it is |
|---|---|
| [`gdcli`](gdcli/README.md) | CLI for reading and editing a Godot project through Godot itself (scenes, tile maps, project settings, sprites and tile data from art) and for running scenes with scripted input and screenshots. Art from scratch with no other tools: `.sprite` text sprites (grids, frames built from frames, animations) and `.tiles` tables become sheets, SpriteFrames and TileSets; previews and image comparison. Comes with an editor plugin each project carries a copy of. |

Users so far (the author's own games): `space-platformer-2`, and `games/mantle-godot/` in
`handheld-games`.

## Layout

- `<tool>/`: one folder per tool, with its own `README.md` (what it does, how a project
  uses it, how to test it).
- `fixtures/<name>/`: Godot projects that tools' tests run against, never a real game.
  `fixtures/platformer/` is a copy of space-platformer-2's game (`level1.tscn`, `Player`,
  `Drone`, a corner-terrain tileset and its Aseprite art). Tests copy a fixture to a temp
  dir; a fixture's `.godot/` import cache is made on the first run and gitignored.
- `skills/<skill-name>/`: each tool's agent skill (`SKILL.md`; gdcli's is
  `godot-project-editing`). Link or mount it into `~/.claude/skills/<skill-name>`; see `gdcli/README.md` "Using it in a project".
- `install.sh`: the installer above. `dist/` (gitignored) is build output
  (`deno task build` in a tool's folder).
- `.github/workflows/release-<tool>.yml`: a `<tool>-v<version>` tag publishes a release.
- `.plans/`: what's built and what's next, for every tool (`plan.md`). Plan files are
  named `<tool>-<topic>.md`.

## Needs

`godot` 4.7 on PATH (or `GODOT`); a display for rendered runs (Xvfb on a headless Linux
box). Working on the tools themselves needs `deno`. Each tool's README lists anything
else.
