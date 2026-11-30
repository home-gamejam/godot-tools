# gdcli-pixel-art: art from scratch without Aseprite (text sprites, previews, tile tables, image tools)

## Checklist

- [x] The two formats specified first: "Sprite files" and "Tile tables" sections in `gdcli/README.md`, as below
- [x] `gdcli/png.ts` and `gdcli/image.ts`: PNG read/write and image operations, pure TypeScript, no dependencies
- [x] `gdcli image compare` and `gdcli image alpha`; both work outside a project
- [x] `tileset collision` / `terrain` and `sprite build` / `check` use `image.ts` for alpha and comparison (no agentsprite for plain PNGs)
- [x] `gdcli/sprite_text.ts`: the `.sprite` parser and renderer, frame building included; `file:line:col` errors
- [x] `sprite build` / `check` take a `.sprite` source; `--scene` / `--node` become optional (sheet only)
- [x] New or changed PNGs are imported before the bridge assigns them (`reimport`, both `sprite.write` and `tileset.write`)
- [x] `gdcli sprite preview`
- [x] `gdcli/tile_table.ts` and `gdcli tileset build` (with `--check`); bridge `tileset.read` / `tileset.write`
- [x] `BRIDGE_VERSION` 4 (the fixture carries no addon: tests install the current one)
- [x] Fixture files: `assets/walker.sprite`, `assets/walker.palette`, `tests/walker.tscn`, `assets/blocks.tiles`, `assets/blocks.sprite`
- [x] Deno tests: `image_test.ts`, `sprite_text_test.ts`, `tile_table_test.ts`; `assets_test.ts` updated; all green (52 tests, ~8 min, 2026-11-29)
- [x] Docs: `gdcli/README.md` command table, `skills/godot-project-editing/SKILL.md` (with a compact grammar of both formats), root `README.md` tools table
- [ ] **User:** release `gdcli-v0.2.0` (ask before tagging); re-upload the skill in the Claude app

**Depends on:** `gdcli-release` (the release flow). Nothing in it blocks this plan's code.

## Changes made while implementing (2026-11-29)

- **`shift` moves only visible pixels:** transparent ones leave what's under where they
  land, as Mantle's breathing frame needs (a body moved down a pixel over the same feet).
  The README spec says so.
- **Blank lines are skipped everywhere,** inside grids too, rather than ending a grid:
  indentation alone delimits blocks, which is one rule fewer.
- **Comments are `#` followed by a space or the line's end,** so `#2878c8` stays a colour.
- **Alternatives carry their own `sort` and `origin`** (inherited from the tile, and
  overridable), since Godot keeps both per alternative. `TileTable`'s `sort` / `origin`
  moved from the tile to each `TileAlt`.
- **`compare` counts pixels over both canvases when sizes differ.** agentsprite reported
  `changed=0` there. The callers only read `sizeEqual` in that case.
- **`image compare` treats fully transparent pixels as equal** whatever their RGB, since
  PNG writers differ on that.
- **Godot doesn't offset collision polygons by `texture_origin`,** only the picture. Checked
  with a 1×2 tile, origin 0,8: the polygons from `collide ... alpha` sit on the art in a
  screenshot with collision shapes shown. So `alpha` subtracts the origin from the
  picture's pixels.
- **`reimport` is a guarantee rather than a fix:** the plugin already waits for the
  editor's startup scan, which imports new and changed files. A first build into a new
  sheet worked before `reimport` was added.
- **Extra fixture file `assets/blocks.sprite`**, for `blocks.tiles`' pictures.
- **`run_test.ts`' shot comparison** now uses `gdcli image compare` instead of agentsprite.

**First real user, after the release:** handheld-games' `.plans/pending/mantle-tile-table.md`
moves Mantle's TileSet to `tileset build`, which tests the `.tiles` format on a real game.
Anything it finds missing from the format comes back here as a follow-up plan.

## Goal

A new game should be able to go from no art to sprites, animations and a TileSet in
Godot with gdcli alone. Today gdcli's art commands start from an Aseprite file and need
agentsprite (the author's paid Aseprite-driving CLI) even to read a plain PNG's alpha.

- **Text sprites:** a `.sprite` file (a palette, frames as character grids, frames built
  from other frames, animations) that gdcli renders to a sheet PNG and SpriteFrames.
  Agents write and diff it; frame building (patch, shift, mirror, swap) keeps animation
  frames from drifting apart.
- **Previews:** a PNG contact sheet of a sprite's animations, so an agent can look at
  what it made without a live viewer.
- **Tile tables:** a `.tiles` file listing every tile (atlas place, custom data,
  collision, y-sort, alternatives, optionally its picture), built into a TileSet through
  Godot. Generalises `games/mantle-godot/art/build.mjs`, which writes `tiles.tres` by hand.
- **Image tools:** PNG comparison and alpha grids in gdcli itself, for agents (diffing
  images is needed from the start) and for the commands above.

**Not in scope** (decided with the user, 2026-11-29):

- **Reading `.aseprite` files without agentsprite.** gdcli keeps calling agentsprite for
  `.aseprite` sources; that's the line between the free tools and agentsprite.
- **Rigs, tweens, skins and live playback.** That's agentsprite's territory. Frame
  building stays at the four operations below.
- **Art drawn by scripts** (like Mantle's `art/art.mjs`). It stays in the game. A script
  can emit `.sprite` or PNG files that these commands take.

## Decisions (settled with the user, 2026-11-29)

- **Line-based text formats, not JSON**, for both sprites and tile tables. Errors always
  name `file:line:col`. `--json` output prints the parsed form for tools.
- **Image code is pure TypeScript in gdcli** (`png.ts`, `image.ts`), not Godot's `Image`
  through the bridge: each bridge call launches Godot (~5 s), and sprite rendering and
  previews write PNGs anyway. "Godot does the parsing" still holds for Godot's own
  formats (`.tscn`, `.tres`, `project.godot`). PNG isn't one of them.
- **A tile table is the whole truth for its atlas source:** tiles it doesn't list are
  removed, each reported. `--check` shows the differences without writing.

## Existing touchpoints

- `gdcli/main.ts`: command registration. It calls `findProject()` for every command (line
  49); the `image` commands must also run with no `project.godot` above the cwd.
- `gdcli/cli.ts`: the `Command` / `Invocation` types (a way to mark a command as not
  needing a project goes here).
- `gdcli/agentsprite.ts`: loses `alphaGrid` and `compare` (and their types), which move
  to `image.ts`. It stays the only module that runs agentsprite, now only for `.aseprite`
  sources (`withDocument`, `tags`, `frameTimings`, `canvasSize`, `exportHorizontalSheet`,
  `available`).
- `gdcli/commands/sprite.ts`: `sprite build` / `check` gain the `.sprite` source and
  optional `--scene` / `--node`; the sheet comparison moves to `image.ts`; `sprite preview`
  is added. `AnimSpec` / `FrameSpec` / `animationDiff` are reused as they are.
- `gdcli/commands/tileset.ts`: `readAtlas` reads alpha through `image.ts`; `rectangles`,
  `polygon` and `crop` are reused by `tileset build` (`collide <layer> alpha`). Gains
  `tileset build`.
- New `gdcli/commands/image.ts`: the `image` group.
- `gdcli/addon/agent_bridge/commands/sprite.gd`: `sprite.write` takes `reimport`.
- `gdcli/addon/agent_bridge/commands/tileset.gd`: gains `read` and `write` (the existing
  `info`, `collision` and `terrain` stay as they are).
- `gdcli/addon/agent_bridge/version.gd` and `gdcli/bridge.ts`: `BRIDGE_VERSION` 3 → 4.
- `gdcli/tests/assets_test.ts`: imports `AlphaGrid` from `image.ts`; the tileset tests
  no longer need agentsprite (only the `.aseprite` sprite tests do).
- `fixtures/platformer/`: new files only (see "Tests"); its `addons/agent_bridge/` re-synced.
- `gdcli/version.ts`: `GDCLI_VERSION` 0.2.0 at release time.

## Concept boundaries

- **Three meanings of "frame":** a `.sprite` frame is a *named picture*. A SpriteFrames
  frame is *an entry in an animation* (0-based, it can repeat a picture). An Aseprite
  frame is 1-based. `AnimSpec.frames` are SpriteFrames frames.
- **`at` versus atlas coordinates:** in `.sprite` files `at X,Y` is pixels. In `.tiles`
  files a tile's `X,Y` is atlas cells. Never mix them in one statement.
- **`gdcli tileset build`** (a Godot TileSet from a table) is unrelated to agentsprite's
  `tileset new` / `tile add` (Aseprite's own tilesets).
- **`gdcli image compare`** mirrors agentsprite's `image compare` in name and result
  fields on purpose (`CompareResult` moves to `image.ts` unchanged), so the existing
  callers don't change.
- **`sprite preview`** composes PNGs and never launches Godot unless it reads a
  SpriteFrames (`--scene`). **`shot`** renders a scene in Godot. They're different
  commands for different questions.
- **Alpha grid characters** stay `#` (alpha 255), `+` (partial), `.` (0), as
  `tileset.ts`' `AlphaGrid` already uses them. In `.sprite` grids, `.` means transparent
  and `#` is never a palette character, so a grid and an alpha dump can't be confused.
- **`removed`** (a tile the table dropped, `tileset build`) and **`kept`** (an animation
  `sprite build` didn't touch) are different policies on purpose: a SpriteFrames can hold
  hand-made animations, while a table owns its atlas source.

## Contracts

### Paths

As `sprite.ts`' `filePath` today: an absolute path is used as given; `res://…` or a
relative path is under the project. Paths *inside* a `.sprite` or `.tiles` file (`image`,
`palette`) are relative to that file's folder, or `res://…`. The `image` commands, which
may run outside a project, resolve relative paths against the cwd.

### `png.ts` / `image.ts`

```ts
// png.ts
export interface Rgba { w: number; h: number; data: Uint8Array }   // w*h*4, row-major, straight alpha
export function decodePng(bytes: Uint8Array): Promise<Rgba>;       // 8-bit, colour types 0, 2, 3 (with tRNS), 4, 6; non-interlaced
export function encodePng(img: Rgba): Promise<Uint8Array>;         // colour type 6, 8-bit
export function readPng(path: string): Promise<Rgba>;
export function writePng(path: string, img: Rgba): Promise<void>;
// image.ts
export type AlphaGrid = { w: number; h: number; rows: string[] };  // moved from agentsprite.ts, unchanged
export interface CompareResult { identical: boolean; sizeEqual: boolean; a: {w,h}; b: {w,h}; changed: number; bbox: {x,y,w,h} | null }  // moved, unchanged
export function alphaGrid(img: Rgba, rect?: [x, y, w, h]): AlphaGrid;
export function compare(a: Rgba, b: Rgba): CompareResult;          // sizes differ: identical=false, changed counts the union canvas
export function diffImage(a: Rgba, b: Rgba): Rgba;                 // a dimmed, changed pixels magenta (#ff00ff), union canvas
```

Unsupported PNGs (16-bit, interlaced, a bad CRC or chunk order) are `ERR bad-png <path>:
<why>`. zlib is Deno's built-in `CompressionStream` / `DecompressionStream("deflate")`.
`image.ts` also holds whatever blit, scale and fill helpers the renderer and preview need.

### `gdcli image`

| Command | Output |
|---|---|
| `image compare <a.png> <b.png> [--out <diff.png>]` | `OK identical=<b> size_equal=<b> a=<w>x<h> b=<w>x<h> changed=<n>[ bbox=<x>,<y>,<w>,<h>]`; `--out` also writes `diffImage`; exit 0 identical, 1 different (as `sprite check` exits 1 on drift); `--json` is `CompareResult` |
| `image alpha <png> [--rect <x>,<y>,<w>,<h>]` | `OK w=<w> h=<h>` then one line per row of `#` / `+` / `.`; `--json` is `AlphaGrid` |

### Sprite files (`<name>.sprite`)

Line-based. `#` starts a comment (a whole line, or after whitespace at a line's end).
Blank lines are ignored except inside a grid, where they end it. Statements start at
column 0; a block's lines are indented deeper than the statement that opens it. A
block's first line sets its indentation, and every line in it must match exactly. Tabs
are an error. Grid rows contain no spaces.

```
sprite 16x16                        # required, first: the frame size

palette walker.palette              # optional: entries from a .palette file (only palette lines)
palette                             # entries here add to or override the file's
  a #2878c8
  b #f0c8a0
  f #14142080                       # #rrggbb or #rrggbbaa

frame stand at 0,3                  # a base frame: a grid drawn at pixel X,Y (default 0,0)
  ......aaaa......
  .....aabbfa.....
  ....beaccaeb....

frame breathe from stand            # built from another frame: one op per line, applied in order
  shift 0,0 16x12 by 0,1            # move a rect; where it was becomes transparent; overwrites where it lands

frame step from stand
  patch at 5,10                     # a grid over the frame: '.' leaves a pixel, '_' clears it
    dd..
    _.dd

frame left from right
  mirror x                          # x: left-right, y: top-bottom; the whole frame

frame hurt from stand
  swap a=f b=f                      # palette characters, all at once

frame drawn image hand/blue.png 32,0   # a base frame from a PNG: the sprite-size rect at X,Y

anim idle 4fps: stand breathe       # SpriteFrames animation: speed 4, loops
anim step 8fps once: stand step*2   # once: no loop; *N: relative duration N (default 1)
```

- **Palette characters:** printable ASCII except space, `.`, `_` and `#`. Every
  character in a grid must be in the palette (or `.` / `_`). In a base grid, `_` is the
  same as `.`.
- **Grids:** rows top-down from `at`. A short row or a missing row is transparent. Any
  pixel landing outside the frame is an error.
- **`from` references** must name a frame defined anywhere in the file. Cycles are an
  error. Frame and animation names are `[a-z0-9_-]+`; animation names become SpriteFrames
  names as written.
- **The sheet:** every frame once, left to right in file order, in one row
  (`frames × w` by `h`). Animation frame regions are `[i*w, 0, w, h]`. Animations map to
  `AnimSpec` with `speed` = fps, `loop` = not `once`, `duration` = `*N` (1 by default).
- **Errors:** `ERR bad-sprite <file>:<line>:<col>: <message>`, exit 1, the first error
  only, for both syntax and meaning (unknown frame, cycle, bad character, out of bounds).
  For example: `walker.sprite:14:9: row is 17 wide, expected 16`.

```ts
// sprite_text.ts
export interface SpriteDoc { w: number; h: number; frames: { name: string; img: Rgba }[]; animations: AnimSpec[] }
export function parseSprite(path: string): Promise<SpriteDoc>;   // reads palette/image files it names
export function sheetOf(doc: SpriteDoc): Rgba;
```

### `sprite build` / `check` / `preview`

- **The source is picked by extension:** `.sprite` goes through `sprite_text.ts`;
  `.aseprite` / `.ase` go through agentsprite as today. Anything else is `ERR
  unknown-source`.
- **`--scene` and `--node` are optional, but only together** (one alone is a usage
  error). Without them, `build` writes only the sheet, and `check` checks only the sheet.
- **`build`** replaces the sheet only when its pixels differ (`image.ts compare`), then
  writes the animations (`sprite.write`, with `reimport: [sheet]` when the sheet is new or
  changed). The output is as today.
- **`check`** never prints `SKIP` for a `.sprite` source.
- **`sprite preview <source> [--scale <n>] [--changes] [--out <png>]`**, or **`sprite
  preview --scene <scene> --node <node> [...]`**, which previews the SpriteFrames as the
  game has it (`sprite.read`, then the atlas PNGs' regions):
  - One row per animation, in order, frames left to right, each scaled by `--scale`
    (default 4) with a gap between frames. Transparent pixels show on a two-grey checker.
  - For a file source, a last row with every frame in sheet order.
  - `--changes` adds a row under each animation showing, for each frame, `diffImage`
    against the frame before it (the first frame against the last).
  - The output goes to `--out`, or to a new file in the OS temp dir (never inside the
    project unless `--out` says so).
  - It prints `OK out=<path> scale=<n> rows=<n>`, then `row <i> anim <name> frames=<n>
    fps=<f> loop=<b> durations=<d,...>` per animation and `row <i> frames <n>` for the
    last row. `--json` gives the same as data.

### Tile tables (`<name>.tiles`)

The same lexical rules as `.sprite`.

```
tileset 16x16                       # required, first: the tile size
texture res://assets/tiles.png      # the atlas PNG: written by build when any tile has an image, else read
physics wall layer=1 mask=0         # physics layers in order (index 0, 1, ...); layer/mask: layer numbers 1-32, comma-separated, or 0 for none
physics vent layer=2 mask=0
data name string                    # custom data layers in order: string | int | float | bool
data kind int

tile 0,0 name=ash-0 kind=0          # atlas cell X,Y; data as key=value (strings bare or "quoted")
  image ground.sprite ash-0         # its picture: a frame of a .sprite file ...
tile 4,0 name=grate kind=1
  image grate.png 0,0               # ... or the tile-size rect of a PNG at X,Y
  collide wall                      # the whole cell
tile 3,1 size=1x2 sort=8 origin=0,8 name=tree-0 kind=1   # size_in_atlas, y_sort_origin, texture_origin
  collide wall rect -4,-1,4,8       # x0,y0,x1,y1 from the cell's centre
  collide wall poly -3,0,3,0,0,8    # a polygon, flat points from the centre
  collide vent alpha                # rectangles covering the opaque pixels (tileset collision's rule)
  alt 1 kind=2                      # alternative 1: the same picture, its own data and collision
    collide vent
```

- **Reserved keys:** `size`, `sort` and `origin` are tile properties. A `data` layer
  can't use those names. Omitted data takes the layer's type default.
- **Pictures:** a tile's picture, `image`, is `size × tile size`. When any tile has one,
  build composes the texture (unlisted cells transparent, the size of the furthest tile)
  and replaces the file only when its pixels differ. When none has one, the texture must
  exist, and `collide ... alpha` reads it.
- **What build owns:** the atlas source's tiles, the TileSet's `tile_size`, its physics
  layers and its custom data layers (all set to exactly the table's). Terrain sets,
  navigation, occlusion, other sources and every other setting are left alone. Removing
  a physics layer shifts later layers' indices, so README says so.
- **Errors:** `ERR bad-tiles <file>:<line>:<col>: <message>`, the first only. Examples:
  two tiles in the same cell, overlapping multi-cell tiles, an unknown physics layer or
  data key, a value of the wrong type, an image of the wrong size.

```ts
// tile_table.ts
export interface TileTable {
  tileSize: [number, number]; texture: string;                 // res://
  physics: { name: string; layer: number; mask: number }[];   // bitmasks
  data: { name: string; type: "string" | "int" | "float" | "bool" }[];
  tiles: { coords: [number, number]; size: [number, number]; sort: number; origin: [number, number];
           alternatives: { id: number; data: Record<string, unknown>; polygons: { layer: number; points: number[] }[] }[] }[];  // id 0 first
}
export function parseTiles(path: string): Promise<{ table: TileTable; texture: Rgba | null }>;  // texture: composed, or null when no tile has an image
```

### `tileset build`

`tileset build <table.tiles> --tileset <tileset.tres> [--source <id>] [--check]`

- **The TileSet** is created when missing. The atlas source is `--source`, or else the
  first atlas source, or a new one with id 0.
- **`build`** prints `OK tileset=<res> source=<id> tiles=<n> alternatives=<n> removed=<n>
  texture_changed=<b> created=<b>`, then a `removed <x>:<y>` line per tile it dropped.
- **`--check`** writes nothing. It prints `OK drift=<b>`, then one line per difference
  (`tile 3:1 missing`, `tile 9:9 extra`, `tile 3:1 alt 0 data kind=0 expected=1`, `tile
  3:1 alt 0 polygons differ`, `texture changed=<n> bbox=...`, `physics 1 layer=2
  expected=4`) and exits 1 on drift.
- **Repeatable:** a rebuild of an unchanged table changes no file's bytes (polygons
  compared with tolerance, as `animationDiff` does).

### Bridge (`BRIDGE_VERSION` 4)

- **`sprite.write`:** an optional new argument `reimport: string[]` (res paths). The
  bridge makes the editor import each one (new or changed) before loading any of them,
  so a new sheet no longer fails with "is it imported?". Everything else is unchanged.
- **`tileset.read`** `{tileset, source}` → `TileTable` minus `texture`'s pixels (the
  `texture` res path is included), from the TileSet as saved.
- **`tileset.write`** `{tileset, source, table: TileTable, reimport: string[]}` →
  `{source: int, created: bool, tiles: int, alternatives: int, removed: [[x, y], ...]}`.
  It saves through `ResourceSaver` to the same path (keeping UIDs), as the other writes
  do.
- **Diffs are worked out in the CLI** (`tileset build --check` compares `tileset.read`
  with the parsed table), as `sprite check` does with `sprite.read`.

## Tests

The rules in `CLAUDE.md`: everything runs against `fixtures/platformer/` in a temp copy,
never a real game. New fixture files only:

- `assets/walker.sprite` (uses every statement and op) and `assets/walker.palette`.
- `tests/walker.tscn`: an `AnimatedSprite2D` with an empty `SpriteFrames`, to build into.
- `assets/blocks.tiles`: a few tiles with images from a `.sprite`, every collide form,
  one multi-cell tile and one alternative.

Test files:

- **`gdcli/tests/image_test.ts`:**
  - Decodes PNGs of colour types 0, 2, 3 (with tRNS), 4 and 6, and round-trips through
    the encoder.
  - `bad-png` for 16-bit and interlaced files.
  - `compare` and `diffImage` on known images, with sizes equal and unequal.
  - `alphaGrid` of `assets/platform-tiles.png` equals agentsprite's for the same file
    (skipped without agentsprite: a one-time parity check of the port).
  - `image compare` / `alpha` run from a directory with no `project.godot`.
- **`gdcli/tests/sprite_text_test.ts`:**
  - Every statement and op renders the expected pixels.
  - Each error kind gives the right `file:line:col`.
  - `sprite build` into `tests/walker.tscn` writes the expected SpriteFrames (via
    `sprite.read`), and a second build leaves `git status` clean.
  - `sprite check` finds drift after a grid edit.
  - Sheet-only build and check without `--scene` / `--node`.
  - `sprite preview` writes a PNG of the expected size and rows, with `--changes`, and
    from `--scene`.
- **`gdcli/tests/tile_table_test.ts`:**
  - Parse errors.
  - Building `blocks.tiles` into a new `.tres` (`created=true`), then a rebuild leaves
    `git status` clean.
  - `--check` reports each kind of difference and exits 1.
  - Dropping a tile from the table gives `removed`.
  - `collide ... alpha` equals what `tileset collision` writes for the same tile.
  - Terrain sets and other sources survive a build.
- **`gdcli/tests/assets_test.ts`:** still green. Its tileset tests run without agentsprite.

## Docs

- **`gdcli/README.md`:** the command table (`image compare`, `image alpha`, `sprite
  preview`, `tileset build`; `sprite build` / `check` take `.sprite`; tileset collision
  and terrain no longer need agentsprite), plus "Sprite files" and "Tile tables", the
  full specs above. These are written first: implementing follows them.
- **`skills/godot-project-editing/SKILL.md`:**
  - Picking-table rows for the new commands.
  - A compact grammar of both formats: the skill is the only file uploaded to the Claude
    app, so cloud sessions can't read the README.
  - Pitfalls: `image compare` replaces `agentsprite image compare`.
- **Root `README.md`:** gdcli's row in the tools table mentions text sprites and tile
  tables.

## .gitignore

Nothing new. Previews go to the OS temp dir by default, as `shot` does.
