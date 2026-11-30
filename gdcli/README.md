# gdcli

A CLI agents use instead of hand-editing Godot's text formats or writing throwaway
scripts: scene trees and properties, tile maps, project settings, sprites and tile data
from art, and scripted runs with screenshots. Godot does all the parsing and saving; the
CLI only sends requests and formats answers.

Built in space-platformer-2 as `gdctl` (2026-10), moved to godot-tools (2026-11-26),
renamed `gdcli` (2026-11-27).

## Layout

- The CLI (Deno): `gdcli` is the shim; `main.ts`, `cli.ts` (command registry, argument
  parsing), `bridge.ts` (the editor transport, project lookup), `output.ts` (output
  conventions), `commands/*.ts` (one file per group), `agentsprite.ts` (the only module
  that runs `agentsprite`).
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
`shot` need a display (`xvfb-ensure` in the devcontainers); `sprite` and `tileset` need
`agentsprite` (`AGENTSPRITE` overrides it).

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
| `sprite build <src.aseprite> --sheet <png> --scene <scene> --node <node>` | export the horizontal sheet (replaced only if pixels differ) and write one `SpriteFrames` animation per Aseprite tag (lowercased); other animations are kept. Needs agentsprite |
| `sprite check <src.aseprite> --sheet <png> --scene <scene> --node <node>` | drift check of sheet pixels + tag animations; `OK drift=false`, or `drift=true` + one line per difference and exit 1; `SKIP` without agentsprite |
| `tileset collision <tileset.tres> [--source <id>] [--layer <n>]` | replace every tile's collision with rectangles covering exactly its opaque (alpha 255) pixels. Needs agentsprite |
| `tileset terrain <tileset.tres> [--source <id>] [--terrain-set <n>] [--terrain <n>] [--tiles <x0>:<y0>-<x1>:<y1>]` | match-corners peering bits from which 8×8 quadrants are mostly opaque; `--tiles` limits it to one atlas block. Needs agentsprite |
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
  file-reading tool); compare two with `agentsprite image compare <a.png> <b.png>`.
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
