---
name: godot-project-editing
description: Reads, edits and runs Godot 4 projects through Godot itself with the gdcli CLI, installing it when missing. Use when working in a Godot 4 project: inspecting or changing scenes, node properties, tile maps or project settings (inputs, physics layers, autoloads); making pixel-art sprites, animations and TileSets from text (.sprite and .tiles files) or SpriteFrames and tile collision from Aseprite art; previewing sprites or comparing images; running a scene headless with scripted input, watched values or screenshots; or before hand-editing a .tscn, .tres or project.godot, decoding tile_map_data, or writing a throwaway -s script to inspect a scene.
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
| Make sprites and animations from nothing | write a `.sprite` file (below), `sprite build <f.sprite> --sheet <png> --scene <scene> --node <node>`; look with `sprite preview <f.sprite> [--changes]` |
| SpriteFrames from Aseprite tags | `sprite build / check <f.aseprite> ...` (needs agentsprite) |
| A TileSet from a table | write a `.tiles` file (below), `tileset build <f.tiles> --tileset <res.tres>`; `--check` for drift |
| Tile collision / terrain from tile alpha | `tileset collision / terrain <tileset.tres>` |
| Compare two images, or see a PNG's alpha | `image compare <a> <b> [--out diff.png]` (exit 1 when they differ), `image alpha <png>` (no project needed) |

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

## Text sprites and tile tables

Both are line-based: statements at column 0, blocks indented deeper (spaces, one
indentation a block), `# ` comments, blank lines ignored. Paths are relative to the file
or `res://`. Errors are `ERR bad-sprite|bad-tiles <file>:<line>:<col>: <message>`: fix
that spot and rerun.

```
sprite 16x16                       # first: the frame size
palette shared.palette             # optional: a file of `<char> #rrggbb[aa]` lines
palette
  a #2878c8                        # a char (not space . _ #) and its colour
  f #14142080
frame stand at 0,3                 # a grid; . transparent; short rows/missing rows transparent
  ......aaaa......
  .....aaaafa.....
frame breathe from stand           # built from another frame, ops in order:
  shift 0,0 16x12 by 0,1           #   move a rect (transparent moved pixels leave what's under)
frame step from stand
  patch at 5,10                    #   paint a grid over it: . leaves a pixel, _ clears it
    ff..
    _.ff
frame left from stand
  mirror x                         #   x left-right, y top-bottom
frame hurt from stand
  swap a=f                         #   recolour palette colours (all pairs at once)
frame art image hand/blue.png 32,0 # the frame-size rect of a PNG
anim idle 4fps: stand breathe      # an animation; `once` before the colon: no loop
anim walk 8fps: stand step*2 left  # *N: relative duration
```

Build frames from a base frame with ops instead of redrawing whole grids: the parts that
shouldn't move can't drift. The sheet is every frame once, left to right in file order.

```
tileset 16x16                      # first: the tile size
texture blocks.png                 # the atlas PNG (inside the project); composed from images
physics wall layer=1 mask=0        # TileSet physics layers in order; names are labels
data name string                   # custom data layers: string | int | float | bool
data kind int
tile 0,0 name=block kind=1         # atlas cell; data as key=value ("quoted" for spaces)
  image blocks.sprite block        # a .sprite frame, or: image tiles.png 16,0
  collide wall                     # the whole cell; or rect x0,y0,x1,y1 / poly x,y,... / alpha
tile 1,0 size=1x2 sort=8 origin=0,8 name=tree   # size in cells, y-sort origin, texture origin
  collide wall rect -4,-1,4,8      # pixels from the map cell's centre, y down
  alt 1 kind=2                     # an alternative: inherits data/sort/origin, not collision
    collide wall alpha
```

`tileset build` owns the atlas source's tiles (unlisted ones are removed and reported),
its texture, and the TileSet's tile size, physics and custom data layers; terrain sets
and other sources are left alone. Atlas cells are what tile maps store: don't move a tile
that maps use.

## Pitfalls

- Each editor-backed call takes ~5 s: batch what you need into one `set` or one `run`.
- Nodes inside an instanced scene can't be edited from the instancing scene
  (`not-editable`): edit the instanced `.tscn`.
- `shot` and `run --shot*` need a display (on a headless Linux box, Xvfb: `xvfb-run gdcli ...`, or `xvfb-ensure` in the author's devcontainers); PNGs go
  to the OS temp dir, never inside the project. Look at one with the Read tool; compare
  two with `gdcli image compare <a.png> <b.png> --out diff.png` (differences in magenta).
- `tilemap set / erase` don't fix up terrain; `tilemap paint` does, but a fully solid
  `w×h` block needs a `(w+2)×(h+2)` paint. Check with `tilemap solid`.
