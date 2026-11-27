# godot-tools

Tools for agent game development in Godot 4: today that is **`gdctl`**, a CLI agents use
instead of hand-editing Godot's text formats or writing throwaway scripts. Godot does all
the parsing and saving; the CLI only sends requests and formats answers.

It was built in `space-platformer-2` (2026-10) and moved here (2026-11-26) to be shared by
every Godot project. Users so far: `games/space-platformer-2`, `games/handheld-games`
(`games/mantle-godot/`).

## Layout

- `gdctl/`: the CLI (Deno, `gdctl/gdctl` is the shim). `cli.ts` (command registry, argument
  parsing), `bridge.ts` (the editor transport, project lookup), `output.ts` (output
  conventions), `commands/*.ts` (one file per group), `agentsprite.ts` (the only module
  that runs `agentsprite`).
- `addons/agent_bridge/`: the editor plugin each project carries a copy of (Godot loads
  plugins only from the project's own `addons/`). `plugin.gd` (inert unless
  `GDCTL_REQUEST` is set), `dispatcher.gd` (routing), `commands/*.gd`, and
  `runtime_runner.gd` (the `-s` script behind `gdctl run` / `shot`).
- `tests/fixture/`: a Godot project the tests run against (a copy of space-platformer-2's
  game: `level1.tscn`, `Player`, `Drone`, the tileset and its Aseprite art).
- `skills/gdctl/`: the agent skill for using gdctl in a project.
- `.plans/`: what's built and what's next (`plan.md`).

## Using it in a project

Until the install plan lands (`.plans/pending/gdctl-install.md`):

1. Copy `addons/agent_bridge/` into the project's `addons/` and enable it in
   `project.godot`:
   ```ini
   [editor_plugins]
   enabled=PackedStringArray("res://addons/agent_bridge/plugin.cfg")
   ```
   It is inert in normal editor use. Re-copy it after changing it here.
2. Run the CLI from anywhere inside the project (it walks up to the nearest
   `project.godot`): `/workspaces/tools/godot-tools/gdctl/gdctl <group> <command>`. The
   shim resolves symlinks, so `ln -s /workspaces/tools/godot-tools/gdctl/gdctl
   ~/.local/bin/gdctl` works too.

Needs `godot` (4.7; `GODOT` overrides the binary) and `deno` on PATH; `run --shot*` and
`shot` need a display (`xvfb-ensure` in the devcontainers); `sprite` and `tileset` need
`agentsprite` (`AGENTSPRITE` overrides it).

## Commands

`gdctl --help` lists them all; `gdctl <group> <command> --help` shows one.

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
| `check [<path>...]` | parse-check `.gd` files (default: all except `addons/`); errors as `error res://x.gd:N: msg`. Doesn't load autoloads yet (`.plans/pending/gdctl-check-autoloads.md`) |
| `run <scene> [--frames N] [--input <spec>] [--watch <a,b,…>] [--every K] [--eval <frame>:<expr>]... [--stop-when <expr>] [--shot <f1,f2,…> \| --shot-every K] [--debug-collisions] [--out <dir>]` | run a scene (never saves): table of watched values, eval results, saved frames |
| `shot <scene> [--frame N] [--input <spec>] [--debug-collisions] [--out <path.png>]` | render one frame (default 30) to a PNG; `OK path=<png>` |
| `test` | run `res://tests/run_tests.gd`; `ok`/`FAIL` lines, failures, `OK passed=<n> failed=<n>` |
| `sprite build <src.aseprite> --sheet <png> --scene <scene> --node <node>` | export the horizontal sheet (replaced only if pixels differ) and write one `SpriteFrames` animation per Aseprite tag (lowercased); other animations are kept. Needs agentsprite |
| `sprite check <src.aseprite> --sheet <png> --scene <scene> --node <node>` | drift check of sheet pixels + tag animations; `OK drift=false`, or `drift=true` + one line per difference and exit 1; `SKIP` without agentsprite |
| `tileset collision <tileset.tres> [--source <id>] [--layer <n>]` | replace every tile's collision with rectangles covering exactly its opaque (alpha 255) pixels. Needs agentsprite |
| `tileset terrain <tileset.tres> [--source <id>] [--terrain-set <n>] [--terrain <n>] [--tiles <x0>:<y0>-<x1>:<y1>]` | match-corners peering bits from which 8×8 quadrants are mostly opaque; `--tiles` limits it to one atlas block. Needs agentsprite |
| `tilemap info <scene>:<node>` | `OK cells=<n> rect=<x,y,w,h> tile_size=<w>x<h> tileset=<res path>` |
| `tilemap dump <scene>:<node> [--rect x,y,w,h] [--format ascii\|cells]` | placed tiles: `origin <x>,<y> size=<w>x<h>` header, a character grid (`.` empty) and a legend `<char> = <source>:<ax>,<ay>[:<alt>]`; or `cell <x>,<y> source= atlas= alt=` lines |
| `tilemap solid <scene>:<node> [--rect x,y,w,h]` | what the TileSet's collision covers: `#` full, `+` partial, `.` none (not collision a scene builds at run time) |
| `tilemap cell <scene>:<node> <x>,<y>` | `cell x,y source= atlas= alt= px= solid=full\|partial\|none terrain=<set>:<n>\|none` (empty: `source=-1`; `px` = cell centre in layer coordinates) |
| `tilemap set <scene>:<node> <x>,<y> <source>:<ax>,<ay>[:<alt>]` | place one tile (no terrain fix-up) and save |
| `tilemap erase <scene>:<node> --rect x,y,w,h` | remove the tiles in the rect (no terrain fix-up); `OK erased=<n>` |
| `tilemap paint <scene>:<node> --terrain-set <n> --terrain <n> (--rect x,y,w,h \| --cells "x,y;x,y") [--erase]` | Godot's terrain brush (`set_cells_terrain_connect`); neighbours re-fit; `--erase` removes the terrain; `OK painted=<n> changed=<n>` (`changed` includes neighbours) |

- `<scene>` is a project path (`main.tscn` or `res://main.tscn`); `<node>` is relative to
  the scene root (`.`, `Player`, `Player/Camera2D`). Nodes inside an instanced scene are
  edited in that scene, not the instancing one (`not-editable`).
- **Writes** run in the headless editor and save to the same path, keeping UIDs and
  `ext_resource` ids. Each editor-backed call launches `godot --headless --editor` (~5 s).
- **Values** are Godot literals (`var_to_str` / `str_to_var`): `Vector2(1, 2)`, `"text"`,
  `5`, `true`, `NodePath("../TileMapLayer")`. Anything gdctl prints can be pasted back into
  `set` unchanged. Resources print and are written as a quoted `"res://…"` path; node
  references as a `NodePath` relative to the node. Quote values in the shell:
  `gdctl scene set main.tscn Enemy 'position=Vector2(1, 2)'`.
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
  project (Godot would import them).
- **`tilemap`**: cells are map coordinates `x,y` (x right, y down), rects `x,y,w,h` in
  cells. `dump` / `solid` without `--rect` read the used rect, refused
  (`region-too-large`) beyond 200×200 cells. Match-corners painting only joins cells
  painted together: a painted area's outer edge is half-cell corner pieces, so a fully
  solid `w×h` block needs a `(w+2)×(h+2)` paint, and painted cells don't merge with
  existing edge tiles. Check the result with `tilemap solid`.

## Developing

```sh
cd gdctl && deno check main.ts tests/*.ts
deno test -A gdctl/tests/                 # ~5 min; needs godot, a display for shot tests
deno test -A gdctl/tests/core_test.ts     # one file
```

Tests copy `tests/fixture/` plus `addons/agent_bridge/` to a temp dir, commit it as a git
baseline and run the real CLI against the copy. The first run imports the fixture once and
keeps its `.godot/` (gitignored). See `CLAUDE.md` for the rules of the repo.
