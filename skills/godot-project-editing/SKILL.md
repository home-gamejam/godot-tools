---
name: godot-project-editing
description: Reads and edits Godot 4 projects through Godot itself with the gdcli CLI (installing it when missing) - scene trees and node properties, tile maps, project settings (inputs, physics layers, autoloads), SpriteFrames from Aseprite, tileset collision - and runs scenes headless with scripted input, watched values and screenshots. Use in any Godot 4 project, before hand-editing a .tscn, .tres or project.godot, decoding tile_map_data, or writing a throwaway -s script to inspect or debug a scene. Keywords: Godot, .tscn, .tres, TileMapLayer, scene tree, headless, screenshot, gdcli.
---

# gdcli

`gdcli` sends each request to Godot (the headless editor for reads and writes, a runtime
runner for `run` / `shot`) and prints the answer. Writes save through Godot, keeping UIDs
and `ext_resource` ids, so prefer it over editing Godot's text formats by hand.

## Before the first call

- **Find it:** `gdcli` on PATH, else `/workspaces/tools/godot-tools/gdcli/gdcli` (the
  author's devcontainers), else `~/.local/bin/gdcli`. Run it from anywhere inside the
  project; it walks up to the nearest `project.godot`.
- **Not installed: install it.** In a cloud session (`CLAUDE_CODE_REMOTE=true`) just do
  it; elsewhere ask first. One standalone binary, checksum-verified, from the GitHub
  releases of `home-gamejam/godot-tools` (no Deno, no sudo; reruns update it):

  ```sh
  curl -fsSL https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh | sh -s -- --bin-dir "$( [ "$(id -u)" = 0 ] && echo /usr/local/bin || echo "$HOME/.local/bin" )"
  ```

  It prints `OK gdcli=<path> version=<v>`. If it warns the dir isn't on PATH, call gdcli
  by that path (each shell starts fresh, so an `export` doesn't last). `--version <v>`
  pins a release. A failed download (`ERR download-failed`) in a cloud session usually
  means the environment's network access blocks GitHub: tell the user.
- **It needs Godot 4** (`godot` on PATH, or `GODOT` set to the binary); the installer
  warns when it's missing. Without Godot, tell the user before falling back to hand edits.
- **The project needs gdcli's editor plugin** at `addons/agent_bridge/`, the same version
  as the CLI. `gdcli addon status` checks (`current=true`). If the addon is missing, ask
  before `gdcli addon install` (copies it and enables it in `project.godot`). If a
  command fails with `addon-outdated`, run `gdcli addon sync` and say so: the project
  never edits its copy, so syncing loses nothing; commit the result with the change.
- **The project's docs win:** its README or CLAUDE.md may name its layers, scenes and
  any commands that don't work there.
- `gdcli --help` lists every command; `gdcli <group> --help` a group's;
  `gdcli <group> <command> --help` one.

## Picking a command

| Want | Use |
|---|---|
| What the project defines | `project info`, `project inputs`, `project layers` |
| A scene's nodes and values | `scene tree <scene>` (authored), `--resolved` (effective), `scene get` |
| Change a scene | `scene set`, `scene add`, `scene remove` |
| See or change a tile map | `tilemap info`, `tilemap dump` (ASCII grid), `tilemap cell`, `tilemap set / erase / paint` |
| What collides on a tile map | `tilemap solid` (TileSet collision only, no run); `run <scene> --frames 1 --solid <layer node>[@x,y,w,h] --mask <layers>` (the physics space after `_ready`: bodies and collision the game builds in code, filtered to the layers that stop a body) |
| Does a behaviour work | `run <scene> --frames N --input <spec> --watch <node:prop,...>`, `--eval`, `--stop-when` |
| Run the project's tests | `test` (every suite in `gdcli.json`), `test <suite>...`; no `gdcli.json`: `res://tests/run_tests.gd` |
| What it looks like | `shot <scene> --frame N` (then read the PNG), `run ... --shot 0,30,60` |
| Parse and compile errors | `check` (autoload names resolve) |
| Is the project's addon current | `addon status`; `addon sync` to update it, `addon install` the first time |
| Sprites and tile data from art | `sprite build / check`, `tileset collision / terrain` (need agentsprite) |

## Conventions

- `<scene>` is a project path (`main.tscn` or `res://main.tscn`); `<node>` is relative to
  the scene root (`.`, `Player/Camera2D`). Tile map layers are `<scene>:<node>`.
- **Values are Godot literals:** `Vector2(1, 2)`, `"text"`, `5`, `NodePath("../X")`,
  resources as `"res://…"`. Anything gdcli prints pastes back into `set` unchanged.
  Single-quote them in the shell: `'position=Vector2(1, 2)'`.
- **Output:** first line `OK k=v ...`, then one record per line; `--json` for the raw
  result. Errors are `ERR <code> <message>` on stderr; exit 1 error, 2 bad invocation.
- **`run`** never saves. Frame `f` is the f-th physics step (60 per second,
  deterministic). `--input "0-59:move_right 20:jump"` holds input actions over inclusive
  frame ranges. `--watch Player:position,Player:velocity:x` samples every `--every`
  frames (default 30). `--eval <frame>:<expr>` / `--stop-when` are Godot `Expression`s
  with scene nodes bound by name (`"Player.health < 5"`).
- **`run --solid`** prints `tilemap solid`'s `#` full / `+` partial / `.` none grid
  (header `solid origin=... size=... mask=...`) for what collides after the last frame.
  `--mask` is physics layer numbers or `project layers` names (`1,5`, `wall,vent`) and
  matches bodies' `collision_layer`: pass the `collision_mask` of the body asking "can I
  get through here". Areas never count.
- **`test`** runs each suite in the project's `gdcli.json` (beside `project.godot`;
  `"tests": {"<name>": {"script" | "scene", "args", "env", "timeout", "rendered",
  "realtime"}}`) as one Godot launch: `suite <name> ok|FAIL` per suite, then its
  `ok <test>` / `FAIL <test>` lines, or the output's tail when it failed with none. A
  suite that prints no such lines passes or fails on Godot's exit code.

## Pitfalls

- Each editor-backed call takes ~5 s: batch what you need into one `set` or one `run`.
- Nodes inside an instanced scene can't be edited from the instancing scene
  (`not-editable`): edit the instanced `.tscn`.
- `shot` and `run --shot*` need a display (on a headless Linux box, Xvfb: `xvfb-run gdcli ...`, or `xvfb-ensure` in the author's devcontainers); PNGs go
  to the OS temp dir, never inside the project. Look at one with the Read tool; compare
  two with `agentsprite image compare <a.png> <b.png>` (when agentsprite is on PATH).
- `tilemap set / erase` don't fix up terrain; `tilemap paint` does, but a fully solid
  `w×h` block needs a `(w+2)×(h+2)` paint. Check with `tilemap solid`.
