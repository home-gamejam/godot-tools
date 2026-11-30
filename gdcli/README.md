# gdcli

A CLI agents use instead of hand-editing Godot's text formats or writing throwaway
scripts: scene trees and properties, tile maps, project settings, sprites and tile data
from art (text sprites and tile tables included, so a game can start with no art tools),
image comparison, and scripted runs with screenshots. Godot does all the parsing and
saving of Godot's formats; the CLI sends requests and formats answers. It reads PNGs and
its own text formats itself.

Built in space-platformer-2 as `gdctl` (2026-10), moved to godot-tools (2026-11-26),
renamed `gdcli` (2026-11-27).

## Layout

- The CLI (Deno): `gdcli` is the shim; `main.ts`, `cli.ts` (command registry, argument
  parsing), `bridge.ts` (the editor transport, project lookup), `output.ts` (output
  conventions), `commands/*.ts` (one file per group), `png.ts` / `image.ts` (PNG read and
  write, comparison, alpha grids; no dependencies), `textfmt.ts` (the text formats'
  shared lexer), `sprite_text.ts` (`.sprite` files), `tile_table.ts` (`.tiles` tables),
  `agentsprite.ts` (the only module that runs `agentsprite`, for `.aseprite` sources).
- `addon/agent_bridge/`: the editor plugin. Each project carries a copy at
  `addons/agent_bridge/` (Godot loads plugins only from the project's own `addons/`).
  `plugin.gd` (inert unless `GDCLI_REQUEST` is set), `dispatcher.gd` (routing),
  `version.gd` (`BRIDGE_VERSION`),
  `commands/*.gd`, and `runtime_runner.gd` (the `-s` script behind `gdcli run` / `shot`).
- `tests/`: Deno tests, run against `../fixtures/platformer/`.
- Its skill is `../skills/godot-project-editing/`.

## Using it in a project

1. Install gdcli: the one-liner in the root README's "Install" (a standalone binary with
   the addon inside; the setup-script line there for Claude Code cloud sessions). Or, from a
   checkout, `./install.sh --from-source` links `~/.local/bin/gdcli` to this shim, which
   runs the source with `deno`. Link the skill: `ln -s /path/to/godot-tools/skills/godot-project-editing
   ~/.claude/skills/godot-project-editing`, or upload its `SKILL.md` in the Claude app (root README "Install") so
   cloud sessions get it too (it installs gdcli when it's missing). gdcli runs from anywhere inside a project: it walks up to the
   nearest `project.godot`.

   The author's devcontainers mount the checkout and the skill instead: `devc config` in
   the project on the host, tick `godot-tools` under source folders (mounted at
   `/workspaces/tools/godot-tools`) and `godot-tools/skills/godot-project-editing` under skills
   (mounted at `~/.claude/skills/godot-project-editing`, live), rebuild, and put
   `/workspaces/tools/godot-tools/gdcli` on PATH.
2. In the project, `gdcli addon install`: copies `addon/agent_bridge/` to the project's
   `addons/agent_bridge/` and adds it to `[editor_plugins]` in `project.godot` (the only
   edit gdcli makes to that file as text; nothing else in it changes). Commit both. The
   plugin is inert in normal editor use, so the game still opens in an editor without
   gdcli.
3. After gdcli changes, `gdcli addon sync` makes the project's copy match it (files
   added, changed and removed; the project's `.uid` files kept) and `gdcli addon status`
   says whether it does. The project never edits its copy.

The CLI and the addon share a version (`BRIDGE_VERSION` in `bridge.ts` and
`addon/agent_bridge/version.gd`): every response carries it, and a project whose copy has
another one fails every editor or `run` command with `ERR addon-outdated ... run: gdcli
addon sync`. Bump both when a request or response shape changes or the addon changes in a
way projects must pick up.

Needs `godot` (4.7; `GODOT` overrides the binary) on PATH, and `deno` when run from source; `run --shot*` and
`shot` need a display (`xvfb-ensure` in the devcontainers). Only `.aseprite` / `.ase`
sources need `agentsprite` (`AGENTSPRITE` overrides it); everything else about art,
images and tiles works without it.

## Commands

`gdcli --help` lists them all; `gdcli <group> --help` a group's; `gdcli <group> <command>
--help` one.

| Command | Does |
|---|---|
| `project info` | name, main scene, Godot version, renderer, autoloads, plugins |
| `project inputs` | input actions with deadzone and events (`Key A`, `Joy Axis 0-`) |
| `project layers` | named 2D physics layers: `<n> <name> bit=<value>` |
| `scene tree <scene> [--resolved]` | authored node tree (instances as `<path.tscn>`, only this file's overrides); `--resolved` instantiates and shows effective non-default values |
| `scene get <scene> <node> [<prop>] [--all]` | non-default stored props (`--all`: every stored prop), or one prop |
| `scene set <scene> <node> <prop>=<value>...` | set props and save |
| `scene add <scene> <parent> --name <n> (--type <Class> \| --instance <res://…>) [<prop>=<value>...]` | add a node and save |
| `scene remove <scene> <node>` | remove a node and save |
| `check [<path>...]` | compile `.gd` files in one headless editor, with the project's autoloads and global classes resolved (default: all except `addons/`); errors as `error res://x.gd:N: msg` |
| `run <scene> [--frames N] [--input <spec>] [--watch <a,b,…>] [--every K] [--eval <frame>:<expr>]... [--stop-when <expr>] [--shot <f1,f2,…> \| --shot-every K] [--debug-collisions] [--out <dir>] [--solid <layer node>[@x,y,w,h] [--mask <layers>]]` | run a scene (never saves): table of watched values, eval results, saved frames; `--solid`: what collides after the last frame, as `tilemap solid`'s grid (below) |
| `shot <scene> [--frame N] [--input <spec>] [--debug-collisions] [--out <path.png>]` | render one frame (default 30) to a PNG; `OK path=<png>` |
| `test [<suite>...]` | run the project's test suites (`gdcli.json`, below; without one, `res://tests/run_tests.gd` as `default`), every one or those named, in order: per suite `suite <name> ok\|FAIL [crashed\|timed-out] [passed=<n> failed=<n>]`, its `ok`/`FAIL` lines and failures (or the output's last 20 lines); `OK suites=<n> passed=<n> failed=0`, else `ERR test-failures suites=<n> failed=<n>` |
| `sprite build <source> --sheet <png> [--scene <scene> --node <node>]` | `<source>` is a `.sprite` file (below) or an `.aseprite` / `.ase` file (needs agentsprite). Writes the horizontal sheet (replaced only if pixels differ); with `--scene` / `--node` (together), one `SpriteFrames` animation per `anim` (`.sprite`) or tag (Aseprite, lowercased), and other animations are kept. `OK sheet= animations= sheet_changed=` and `anim` / `kept` lines; sheet only: `OK sheet= frames= sheet_changed=` |
| `sprite check <source> --sheet <png> [--scene <scene> --node <node>]` | drift check of the sheet's pixels (and the animations, with `--scene`); `OK drift=false`, or `drift=true` + one line per difference and exit 1; an Aseprite source prints `SKIP` without agentsprite |
| `sprite preview (<source> \| --scene <scene> --node <node>) [--scale <n>] [--changes] [--out <png>]` | a contact sheet PNG to look at: a row per animation (frames left to right, `--scale` default 4, on a checker), then, for a source, every frame; `--changes` adds under each animation what each frame changes from the one before (magenta); from `--scene`, the SpriteFrames as the game has it. Written to the OS temp dir unless `--out`; `OK out= scale= rows=`, then `row <i> anim <name> frames= fps= loop= durations=`, `row <i> changes <name>`, `row <i> frames <n>` |
| `tileset collision <tileset.tres> [--source <id>] [--layer <n>]` | replace every tile's collision with rectangles covering exactly its opaque (alpha 255) pixels |
| `tileset terrain <tileset.tres> [--source <id>] [--terrain-set <n>] [--terrain <n>] [--tiles <x0>:<y0>-<x1>:<y1>]` | match-corners peering bits from which 8×8 quadrants are mostly opaque; `--tiles` limits it to one atlas block |
| `tileset build <table.tiles> --tileset <tileset.tres> [--source <id>] [--check]` | make one atlas source exactly a `.tiles` table (below), creating the TileSet when missing; the texture is composed from the tiles' images (replaced only if pixels differ). `OK tileset= source= tiles= alternatives= removed= texture_changed= created=`, then `removed <x>:<y>` per tile it dropped. `--check` writes nothing: `OK drift=false`, or `drift=true` + one line per difference (`tile 3:1 missing`, `tile 3:1 alt 0 data kind=0 expected=1`, `texture changed=...`) and exit 1 |
| `image compare <a.png> <b.png> [--out <diff.png>]` | pixel comparison (fully transparent pixels are equal whatever their RGB): `OK identical= size_equal= a=<w>x<h> b=<w>x<h> changed=<n>[ bbox=x,y,w,h]`; exit 1 when they differ; `--out` writes `a` dimmed with the differences magenta. Needs no project |
| `image alpha <png> [--rect x,y,w,h]` | `OK w= h=` then a row per line: `#` alpha 255, `+` partial, `.` transparent. Needs no project |
| `tilemap info <scene>:<node>` | `OK cells=<n> rect=<x,y,w,h> tile_size=<w>x<h> tileset=<res path>` |
| `tilemap dump <scene>:<node> [--rect x,y,w,h] [--format ascii\|cells]` | placed tiles: `origin <x>,<y> size=<w>x<h>` header, a character grid (`.` empty) and a legend `<char> = <source>:<ax>,<ay>[:<alt>]`; or `cell <x>,<y> source= atlas= alt=` lines |
| `tilemap solid <scene>:<node> [--rect x,y,w,h]` | what the TileSet's collision covers: `#` full, `+` partial, `.` none (not collision a scene builds at run time: for that, `run <scene> --solid <node>`) |
| `tilemap cell <scene>:<node> <x>,<y>` | `cell x,y source= atlas= alt= px= solid=full\|partial\|none terrain=<set>:<n>\|none` (empty: `source=-1`; `px` = cell centre in layer coordinates) |
| `tilemap set <scene>:<node> <x>,<y> <source>:<ax>,<ay>[:<alt>]` | place one tile (no terrain fix-up) and save |
| `tilemap erase <scene>:<node> --rect x,y,w,h` | remove the tiles in the rect (no terrain fix-up); `OK erased=<n>` |
| `tilemap paint <scene>:<node> --terrain-set <n> --terrain <n> (--rect x,y,w,h \| --cells "x,y;x,y") [--erase]` | Godot's terrain brush (`set_cells_terrain_connect`); neighbours re-fit; `--erase` removes the terrain; `OK painted=<n> changed=<n>` (`changed` includes neighbours) |
| `addon install` | copy the addon into `addons/agent_bridge/` and enable it in `project.godot`; `OK installed=res://addons/agent_bridge version=<n> enabled=true\|already` (`addon-exists` if it's there) |
| `addon sync` | make `addons/agent_bridge/` match gdcli's copy; `OK version=<old>-><new> changed=<n>`, then `added\|changed\|removed <res path>` lines |
| `addon status` | compare without writing: `OK version=<project> gdcli=<n> current=true\|false` and the lines `sync` would print; exit 1 when not current |

- `<scene>` is a project path (`main.tscn` or `res://main.tscn`); `<node>` is relative to
  the scene root (`.`, `Player`, `Player/Camera2D`). Nodes inside an instanced scene are
  edited in that scene, not the instancing one (`not-editable`).
- **Writes** run in the headless editor and save to the same path, keeping UIDs and
  `ext_resource` ids. Each editor-backed call launches `godot --headless --editor` (~5 s).
  `addon` commands never launch Godot.
- **Values** are Godot literals (`var_to_str` / `str_to_var`): `Vector2(1, 2)`, `"text"`,
  `5`, `true`, `NodePath("../TileMapLayer")`. Anything gdcli prints can be pasted back into
  `set` unchanged. Resources print and are written as a quoted `"res://…"` path; node
  references as a `NodePath` relative to the node. Quote values in the shell:
  `gdcli scene set main.tscn Enemy 'position=Vector2(1, 2)'`.
- **Output**: first line `OK k=v ...`, then one record per line; `--json` prints the raw
  result. Errors go to stderr as `ERR <code> <message>`. Exit 0 ok, 1 error, 2 bad
  invocation. Lists longer than `--limit` (default 200) end with `... <n> more (--limit)`.
- **`run`**: frame `f` is the f-th physics step after the scene enters the tree
  (`--fixed-fps 60`, deterministic). Inputs: `--input "0-59:move_right 20:jump"`
  (`<from>[-<to>]:<action>[+<action>…]`, inclusive; held over the range). `--watch` takes
  `<node>:<prop>[:<sub>]` relative to the scene root, sampled at frame 0, every `--every`
  (default 30) and the last frame; absent → `<missing>`. `--eval` / `--stop-when` are
  Godot `Expression`s with the scene root as `self` and scene nodes bound by name:
  `--stop-when "Player.health < 5"`. Headless by default (~1 s); any `--shot*` switches
  to rendered mode on the display. Screenshots go to the OS temp dir, never inside the
  project (Godot would import them). Look at one with an image viewer (an agent: its
  file-reading tool); compare two with `gdcli image compare <a.png> <b.png>`.
- **`run --solid <node>[@x,y,w,h] [--mask <layers>]`**: the physics space after the last
  frame (`--frames 1`: right after `_ready`), over the cells of the `TileMapLayer`
  `<node>` (relative to the scene root): the rect in its cells, default its used rect
  (refused, `region-too-large`, beyond 200×200). Per cell `#` when colliding shapes cover
  it fully, `+` partly, `.` not, from 6×6 point queries inside the cell. Anything that
  collides counts (static, kinematic, rigid bodies, every TileMapLayer's collision);
  areas don't. `--mask` takes physics layer numbers or names from `project layers`
  (`1,5`, `world,gates`; default every layer) and keeps the bodies whose
  `collision_layer` meets it, i.e. what stops a body with that `collision_mask`. Records,
  after the others: `solid origin=<x>,<y> size=<w>x<h> mask=<layers>|all`, the rows,
  `solid full=<n> partial=<n> none=<n>`; `--json` adds `"solid": {"rect", "mask",
  "cells": [{"cell", "solid"}]}`. Errors: `unknown-node`, `not-a-tilemap`,
  `unknown-layer`. `tilemap solid` (no `mask=`) is the TileSet's polygons only, without
  running: a game that builds or bridges collision in code shows gaps there that
  `run --solid` shows closed.
- **`test`**: each suite is one Godot launch, `godot --headless --fixed-fps 60 --path
  <project>` (see `rendered` / `realtime` below) then `-s <script>` or `<scene>`, then `-- <args...>`. A suite may print
  `ok <test>` / `FAIL <test>` lines (one word a test; `<test>: <message>` lines are its
  failures; a last `N failure(s)` line says it finished); when it prints none, its
  verdict is Godot's exit code. It passes when Godot exits 0 and no `FAIL` line was
  printed; lines without `N failure(s)` and a non-zero exit are `crashed`.
- **`tilemap`**: cells are map coordinates `x,y` (x right, y down), rects `x,y,w,h` in
  cells. `dump` / `solid` without `--rect` read the used rect, refused
  (`region-too-large`) beyond 200×200 cells. Match-corners painting only joins cells
  painted together: a painted area's outer edge is half-cell corner pieces, so a fully
  solid `w×h` block needs a `(w+2)×(h+2)` paint, and painted cells don't merge with
  existing edge tiles. Check the result with `tilemap solid`.

## Text formats: the rules both share

`.sprite`, `.palette` and `.tiles` files are line-based text, written by people and agents
and committed. gdcli reads them; Godot never does (it ignores files it doesn't import).

- **Statements** start at column 0. A statement can open a **block**: the lines after it
  indented deeper. The block's first line sets its indentation, and each of its lines must
  have exactly that indentation, unless it's in a block of its own, nested deeper still.
  Tabs anywhere are an error.
- **Comments:** `#` followed by a space or the line's end, either at the start of a line
  (after any indentation) or after whitespace. `#2878c8` (a `#` then a non-space) is a
  value, not a comment.
- **Blank lines and comment lines** are skipped everywhere, inside blocks too.
- **Tokens** are separated by spaces. Points are `X,Y`, sizes `WxH`, rects `x0,y0,x1,y1`,
  with no spaces inside them. Numbers may be negative.
- **Paths** in a file (an `image`, a `palette`, a `texture`) are relative to that file's
  folder, or `res://…`.
- **Errors** stop at the first problem: `ERR bad-sprite <file>:<line>:<col>: <message>`
  (or `bad-tiles`), exit 1, for syntax and meaning alike. For example:
  `walker.sprite:14:19: row is 17 wide, at most 16 fit`. Lines and columns are 1-based.

## Sprite files (`.sprite`)

A palette, frames as character grids, frames built from other frames, and animations.
`sprite build` renders one into a sheet PNG and SpriteFrames.

```
sprite 16x16                        # required, first: the frame size

palette walker.palette              # entries from a .palette file
palette                             # entries here add to it or override it (the last one wins)
  a #2878c8
  b #f0c8a0
  f #14142080                       # #rrggbb or #rrggbbaa

frame stand at 0,3                  # a base frame: the grid drawn at pixel X,Y (default 0,0)
  ......aaaa......
  .....aabbfa.....
  ....beaccaeb....

frame breathe from stand            # built from another frame: one op a line, in order
  shift 0,0 16x12 by 0,1

frame step from stand
  patch at 5,10
    dd..
    _.dd

frame left from right
  mirror x

frame hurt from stand
  swap a=f b=f

frame drawn image hand/blue.png 32,0

anim idle 4fps: stand breathe
anim step 8fps once: stand step*2
```

- **`sprite WxH`** must be the file's first statement.
- **`palette [<file>]`**, with an optional block of `<char> <colour>` lines. There may be
  several, and later entries override earlier ones. A `.palette` file holds only those
  lines, at column 0. A palette character is printable ASCII except space, `.`, `_` and
  `#`. A colour is `#rrggbb` or `#rrggbbaa`.
- **Base frames:**
  - `frame <name> [at X,Y]` with a grid block: rows top-down from `X,Y`, one character a
    pixel. `.` and `_` are transparent. Every other character must be in the palette. A
    short row, or rows missing at the bottom, are transparent. A pixel that lands outside
    the frame is an error.
  - `frame <name> image <png> X,Y` (no block): the frame-size rectangle of a PNG at
    `X,Y`, which must fit inside the PNG.
- **Built frames:** `frame <name> from <other>` with an optional block of ops, applied in
  order to a copy of `<other>`. The other frame may be defined anywhere in the file.
  Cycles are an error.
  - `shift X,Y WxH by DX,DY`: the rectangle's pixels move by `DX,DY`. Where they were
    becomes transparent. Where they land, the moved pixels replace what's there, except
    transparent ones, which leave it (a body shifted down a pixel over the same feet).
    The rectangle must lie inside the frame. Pixels moved outside it are dropped.
  - `patch [at X,Y]` with a grid block: drawn over the frame. `.` leaves a pixel as it is,
    `_` clears it, and any other character paints its colour.
  - `mirror x|y`: the whole frame, `x` left to right, `y` top to bottom.
  - `swap a=b [c=d ...]`: every pixel of palette colour `a` becomes `b`'s colour, all
    pairs at once. It works on any frame, `image` frames too, by exact colour.
- **`anim <name> <fps>fps [once]: <frame>[*N] ...`** makes a SpriteFrames animation named
  `<name>` at speed `<fps>`. It loops unless it says `once`. `*N` is a frame's relative
  duration (default 1, any positive number).
- **Names** of frames and animations are `[a-z0-9_-]+`, each unique in its kind.
- **The sheet** holds every frame once, left to right in file order, in one row
  (`frames × W` by `H`). Frame `i` is the region `i*W, 0, W, H`.

## Tile tables (`.tiles`)

Every tile of one TileSet atlas source: its atlas place, custom data, collision, y-sort,
alternatives and, optionally, its picture. `tileset build` writes it into a TileSet through
Godot.

```
tileset 16x16                       # required, first: the tile size
texture res://assets/tiles.png      # the atlas PNG: build composes it when a tile has an image, else reads it
physics wall layer=1 mask=0         # TileSet physics layers in order (index 0, 1, ...)
physics vent layer=2
data name string                    # custom data layers in order: string | int | float | bool
data kind int

tile 0,0 name=ash-0
  image ground.sprite ash-0         # its picture: a frame of a .sprite file
tile 4,0 name=grate kind=1
  image grate.png 0,0               # or the tile-size rectangle of a PNG at X,Y
  collide wall                      # the whole cell
tile 3,1 size=1x2 sort=8 origin=0,8 name=tree-0 kind=1
  collide wall rect -4,-1,4,8
  collide wall poly -3,0,3,0,0,8
  collide vent alpha
  alt 1 kind=2
    collide vent
```

- **`tileset WxH`** must be the first statement. **`texture <png>`** is required. It must
  be inside the project, since the TileSet refers to it as `res://…`.
- **`physics <name> layer=<n>[,<n>...] [mask=<n>[,<n>...]]`**: layer numbers 1–32, or `0`
  for none. `mask` defaults to 0. The name is the table's own label, used by `collide`.
- **`data <name> <type>`**: the custom data layers, in order. The names `size`, `sort` and
  `origin` are reserved.
- **`tile X,Y [key=value ...]`**: the tile at atlas cell `X,Y`.
  - Its properties are `size=WxH` (cells, default `1x1`), `sort=<int>` (y-sort origin) and
    `origin=X,Y` (texture origin: positive moves the picture up and left).
  - Every other key is a data layer. Strings are bare tokens or `"quoted"` (JSON
    escapes), ints and floats are numbers, and bools are `true` / `false`. Data a tile
    doesn't give takes its type's default.
  - Two tiles may not share or overlap cells.
- **A tile's block** can hold:
  - `image <file.sprite> <frame>`, or `image <file.png> X,Y`: the picture, exactly
    `size × tile size`. When any tile has an image, build composes the texture from them.
    It's as large as the furthest tile, with unlisted cells transparent, and the file is
    replaced only when its pixels differ. When no tile has one, the texture must exist.
  - `collide <layer>`: the whole cell. `collide <layer> rect x0,y0,x1,y1`, or `collide
    <layer> poly x,y,x,y,x,y[,...]` (3 points or more). `collide <layer> alpha`: rectangles
    covering exactly the picture's alpha-255 pixels (`tileset collision`'s rule).
    Coordinates are pixels from the centre of the tile's map cell, y down. A taller
    picture with an `origin` is placed as Godot draws it.
  - `alt N [key=value ...]` (N ≥ 1) with a block of `collide` lines: an alternative of the
    same picture. It inherits the tile's data, `sort` and `origin` (any of which it may
    override), but not its collision.
- **What `tileset build` owns:** the atlas source's tiles, which become exactly the
  table's, its texture and region size (margins and separation 0), the TileSet's
  `tile_size`, and its physics and custom data layers. Terrain sets, navigation,
  occlusion, other sources and every other setting are left alone. Removing or reordering
  a physics layer shifts the indices other sources use.

## `gdcli.json`

A project's gdcli config, plain JSON beside `project.godot` (gdcli's file, not Godot's;
commit it). Today it names the test suites `gdcli test` runs, in the file's order:

```json
{
  "tests": {
    "gameplay": { "script": "res://tests/run_tests.gd" },
    "smoke": {
      "scene": "res://main.tscn",
      "args": ["--test=res://tests/smoke.gd"],
      "env": { "STAGE": "main" },
      "timeout": 120
    },
    "look": { "scene": "res://main.tscn", "args": ["--frames=60"], "rendered": true },
    "slow": { "scene": "res://main.tscn", "args": ["--frames=600"], "realtime": true }
  }
}
```

- A suite name is `[a-z0-9-]+`, and has exactly one of `script` (run with `-s`) or
  `scene` (run as the main scene).
- Optional: `args` (user args, after `--`), `env` (environment variables for the
  launch), `timeout` (seconds, default 360), `rendered` (`true`: on the display from
  `xvfb-ensure` with `--rendering-driver opengl3 --audio-driver Dummy`, not `--headless`),
  `realtime` (`true`: no `--fixed-fps 60`, so Godot runs in real time; for checks that
  depend on it).
- A malformed file, an unknown key, or a suite with neither or both of `script` / `scene`
  is `ERR bad-config gdcli.json: <what>`; an unknown suite name `ERR unknown-suite`
  (exit 2). Without the file (or its `tests`), the one suite is `default`,
  `res://tests/run_tests.gd`.

## Developing

```sh
deno check main.ts tests/*.ts
deno test -A tests/                 # from gdcli/; ~6 min; needs godot, a display for shot tests
deno test -A tests/core_test.ts     # one file
deno task build                     # ../dist/gdcli/<target>/gdcli for 4 targets, plus release/
deno task build --current           # just this machine's binary, for a quick check
```

Tests copy `../fixtures/platformer/` to a temp dir, install the addon with `gdcli addon
install`, commit it as a git baseline and run the real CLI against the copy. The first run imports the fixture once and
keeps its `.godot/` (gitignored). The repo's rules, and how to cut a release, are in
`../CLAUDE.md`.

The build is `deno compile` with `addon/` included, so a binary's `addon install` writes
the addon that matches it. `version.ts` holds `GDCLI_VERSION` (the release; `gdcli
--version` prints it with `bridge=`), separate from `BRIDGE_VERSION` (the CLI-to-addon
protocol).
