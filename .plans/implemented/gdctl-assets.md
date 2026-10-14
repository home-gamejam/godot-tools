# gdctl-assets — SpriteFrames and tileset data built from the source art

## Checklist

- [x] `tools/gdctl/agentsprite.ts`: the only module that calls `agentsprite`
- [x] `gdctl sprite build` and `gdctl sprite check`
- [x] `gdctl tileset collision` and `gdctl tileset terrain`, both derived from image alpha
- [x] Rebuild `player/player.tscn`'s SpriteFrames and `resources/tiles.tres`'s collision + terrain with the new commands; gameplay tests still pass
- [x] Delete `tools/gen_level.py`; update `CLAUDE.md` (layout list, animation convention, tileset convention)
- [x] Deno tests (`tools/gdctl/tests/assets_test.ts`)

**Depends on:** `gdctl-core` (bridge writes, output conventions).

## Goal

Keep the game's derived data in sync with the art it comes from, by generating it instead
of hand-maintaining it:

- **SpriteFrames from Aseprite tags.** The first player animation was wrong because it
  ignored the tags in `assets/blue.aseprite`; it is correct now but maintained by hand.
- **Tile collision from tile alpha.** `tools/gen_level.py` assumed each tile splits at the
  8 px midline; `agentsprite image get --format alpha` shows the art's edges at 7 px and
  9 px, so collision is off by 1 px in places.
- **Tile terrain bits from tile alpha.** The tileset's terrain peering bits are incomplete
  (e.g. the solid centre tile `2:1` has none), which is the likely reason
  `set_cells_terrain_connect` painted nothing when tested. The `gdctl-tilemap` plan's
  `paint` command needs these to be right.

## Existing touchpoints

- `assets/blue.aseprite` (source, committed) and `assets/blue.png` (its horizontal sheet
  export, committed; currently pixel-identical to a fresh export).
- `player/player.tscn` — its `AnimatedSprite2D` holds an inline `SpriteFrames` with
  animations `idle`, `walk`, `run` (from tags) and `jump` (hand-made, single frame).
- `resources/tiles.tres` — the TileSet: one atlas source (id `1`, `assets/platform-tiles.png`,
  16×16 tiles, terrain set 0 in **match corners** mode, physics layer 0).
- `tools/gen_level.py` — wrote the current collision polygons and bootstrapped the arena.
  **Deleted by this plan**; the arena it painted stays in `level1.tscn`.
- `CLAUDE.md` — its "Layout" list mentions `gen_level.py`; its conventions describe the
  animations as hand-maintained.
- `agentsprite` CLI (on PATH) — `open`, `close`, `tag list --json`, `frame list --json`,
  `export <png> --sheet horizontal`, `image compare <a> <b> --exit-code`,
  `image get --region x,y,w,h --format alpha`. Its frame numbers are **1-based**.

## Contracts

### Agentsprite adapter

`tools/gdctl/agentsprite.ts` is the only code that runs `agentsprite`. It always passes
`--json` where supported and returns typed data:

```ts
type Tag = { name: string; from: number; to: number; direction: string; repeats: number }; // 1-based
type FrameTiming = { frame: number; durationMs: number }; // 1-based
type AlphaGrid = { w: number; h: number; rows: string[] }; // "#"/"." per pixel
```

An `agentsprite` error or missing binary is gdctl error `agentsprite-failed` with
agentsprite's message, exit 1. Commands that need agentsprite say so in their `--help`.

### `gdctl sprite build <source.aseprite> --sheet <png> --scene <scene> --node <node>`

1. Export the horizontal sheet to `<png>` (overwrite).
2. Read tags and frame durations.
3. In the editor bridge: for each tag, write an animation named the tag's name
   **lowercased** into the node's `SpriteFrames`, one `AtlasTexture` per frame
   (`region = Rect2((frame-1)*w, 0, w, h)` on the sheet), looping unless `repeats > 0`.
   Timing: Godot plays a frame for `duration / speed` seconds. Use `speed = 1000 / min(ms in
   the tag)` and per-frame `duration = ms / min(ms)`. `pingpong` direction appends the
   inner frames in reverse; `reverse` reverses the list.
4. **Animations whose names match no tag are left untouched** (`jump` today).
5. Save via the editor bridge (same-path save from `gdctl-core`).

Output: `OK sheet=<png> animations=<n>`, then `anim <name> frames=<n> speed=<fps> loop=<bool>`
per written animation and `kept <name>` per untouched one.

### `gdctl sprite check <source.aseprite> --sheet <png> --scene <scene> --node <node>`

Read-only drift check:

- Export to a temp PNG and run `agentsprite image compare <temp> <png> --exit-code`.
- Compare every tag's frame list, speed, per-frame durations and loop flag with the
  `SpriteFrames` (computed exactly as `build` would write them).
- Output `OK drift=false`, or `OK drift=true` followed by one line per difference
  (`sheet changed=<n> bbox=…`, `anim walk speed=5 expected=10`, `anim run missing`). Exit 1
  on drift.
- If `agentsprite` is not on PATH: print `SKIP agentsprite not available` and exit 0, so the
  check can run anywhere without making agentsprite a hard requirement for the project.

### `gdctl tileset collision <tileset.tres> [--source <id>] [--layer <n>]`

For every tile in the atlas source: read its alpha grid from the atlas texture via the
adapter, build collision polygons that cover exactly the opaque pixels, and write them to
physics layer `<n>` (default 0) through the bridge (`TileData.set_collision_polygons_count`
/ `set_collision_polygon_points`), replacing what was there. Polygon coordinates are
tile-local, centred (a 16 px tile spans −8…8). Fully transparent tiles get no polygons.

- Any decomposition is acceptable (e.g. merged row runs into rectangles) as long as the
  union of polygons equals the opaque pixel set and adjacent rectangles are merged where
  they form a rectangle (fewer seams for `CharacterBody2D`).
- Output: `OK tiles=<n> polygons=<n>`, then `tile <x>:<y> polygons=<n>` per tile.

### `gdctl tileset terrain <tileset.tres> [--source <id>] [--terrain-set <n>] [--terrain <n>]`

For terrain sets in **match corners** mode: set each tile's four corner peering bits
(`top_left_corner`, `top_right_corner`, `bottom_left_corner`, `bottom_right_corner`) to the
terrain if that 8×8 quadrant is mostly opaque (more than half its pixels), else clear them.
Set the tile's own `terrain` to the terrain when all four quadrants are opaque. Tiles with no
opaque pixels are left without terrain. Refuse with error `unsupported-terrain-mode` for any
other mode. Output: `OK tiles=<n>`, then `tile <x>:<y> corners=<TL><TR><BL><BR>` as `1`/`0`.

## Concept boundaries

- **Aseprite frame numbers are 1-based**; Godot `SpriteFrames` frame indices and the
  `agentsprite export --data` JSON (not used here) are 0-based. Convert only in the adapter.
- **Tag-derived animations** (`idle`, `walk`, `run`) vs **hand-made ones** (`jump`) in the
  same `SpriteFrames` — `build` must never delete the latter.
- **`gdctl tileset collision` (polygons from pixels)** replaces **`gen_level.py`'s quadrant
  model**. Do not port the quadrant tables.
- **The arena layout** in `level1.tscn` was painted by `gen_level.py` but is level data now;
  deleting the script does not touch it.

## Validation

- `gdctl sprite check assets/blue.aseprite --sheet assets/blue.png --scene player/player.tscn --node AnimatedSprite2D`
  reports `drift=false` on the current repo (the hand-built animations already match).
- `sprite build` with the same arguments leaves `player/player.tscn` with only
  normalization changes (or none), and `jump` is still present.
- In a temp copy: change a frame duration in the `.aseprite` via `agentsprite`, and
  `sprite check` reports the affected animation and exits 1; `sprite build` fixes it.
- `tileset collision resources/tiles.tres` produces polygons whose covered pixels equal the
  alpha grid for every tile (the test rasterizes the polygons and compares).
- `tileset terrain resources/tiles.tres` gives tile `2:1` all four corners and terrain 0.
- After rebuilding both, the gameplay tests still pass, and a `gdctl shot --debug-collisions`
  (if `gdctl-run` is done) shows collision hugging the art edges.

## .gitignore

Nothing — temp exports go to the OS temp dir.

## Not in this plan

- An editor import plugin that reads `.aseprite` directly (would make agentsprite a hard
  requirement on every machine).
- Packed sprite sheets (horizontal strips only; packed needs `export --data` rects).
- Sprite sheets for the drone (it is drawn in code).

## Deviations (recorded during implementation)

- **Terrain on the whole atlas would mix colour variants.** `assets/platform-tiles.png`
  holds four colour variants (green, red, yellow, blue) of the same 4×4 corner set, and
  all 60 tiles exist in the atlas source. Giving every variant corner bits (the literal
  contract) makes `set_cells_terrain_connect` pick randomly among look-alike tiles. Added
  `tileset terrain --tiles <x0>:<y0>-<x1>:<y1>` (inclusive atlas coords; default all tiles)
  and rebuilt with `--tiles 0:0-3:3` — the green block, the only one `level1.tscn` uses.
  Tiles outside the range are untouched (they had no bits before). `collision` covers all
  60 tiles (every variant is solid art).
- **`sprite build` replaces the sheet only when its pixels differ.** A fresh export of
  unchanged art is pixel-identical but byte-different (1202 → 2432 bytes), which would churn
  the committed PNG. `build` exports to the OS temp dir, compares, and copies over only on a
  difference; its summary line gains `sheet_changed=<bool>`.
- **`sprite check` compares with `image compare --json`** (not `--exit-code`), so a
  difference is data rather than an agentsprite failure; the result is the same.
- **Diff line formats** for `sprite check` (contract gave examples): `anim <a> missing`,
  `anim <a> speed=<n> expected=<n>`, `anim <a> loop=<b> expected=<b>`,
  `anim <a> frames=<n> expected=<n>`, and per frame (Godot's 0-based index)
  `anim <a> frame=<i> duration|region|atlas|texture=<v> expected=<v>`; `sheet changed=<n>
  bbox=x,y,w,h`, `sheet size=WxH expected=WxH`, `sheet missing`.
- **"Opaque" means alpha 255** (`#` in the alpha grid) for both collision and terrain;
  partial alpha (`+`) counts as empty. The current art has no partial pixels.
- **Terrain write details:** a tile with an opaque quadrant gets `terrain_set` set; a tile
  with none has its bits and `terrain` cleared only if it is already in that terrain set,
  else it is left alone. Only alternative 0 of each tile is written.
- **Bridge commands:** `sprite.read` / `sprite.write` and `tileset.info` /
  `tileset.collision` / `tileset.terrain` (`addons/agent_bridge/commands/sprite.gd`,
  `tileset.gd`). The CLI does the geometry and tag maths; the bridge reads layout and
  writes. `build` reuses existing `AtlasTexture`s for the same sheet region (stable ids).
  File arguments (`<source>`, `--sheet`) are project-relative unless absolute; `--sheet`
  must be inside the project. `AGENTSPRITE` env overrides the binary (tests use it for the
  SKIP path).
- **`sprite build` normalization on the current repo:** `player.tscn` gained `uid=` /
  `unique_id=` fields, `"loop": true` became `"loop": 1` (Godot 4.7 stores SpriteFrames loop
  as a loop mode; `jump` too, so this is the editor's own normalization), the default
  `collision_mask = 1` was dropped, and `frame_3..5` moved after `frame_9` (save order
  follows first reference). Since `player.tscn` now has a uid, `level1.tscn`'s first save
  adds `uid=` to its `ext_resource`; `core_test.ts`'s normalization filter now strips that.
- **Gameplay fallout of the 1 px collision change, fixed in `enemies/drone.gd`:**
  - The floor top moved from y=216 to y=217 (the art's edge is 1 px below the tile
    midline); `FLOOR_Y` updated in `tests/run_tests.gd` and `tools/gdctl/tests/run_test.ts`.
  - `test_drone_paths_across_level` failed. It had only been passing by a hair (hit at
    frame 1199 of 1200) because the drone crawled through its path at ~30 px/s: the
    arrival slowdown (`speed ∝ distance`) applied to every 16 px waypoint. With the new
    geometry its trajectory changed slightly and it flew, on a clear *ray*, into a gap in
    the floating chunk that its body could not pass, ending up in grid cells marked solid,
    where A* returns no path. Fixes: (1) slow down only for the final destination, full
    speed through waypoints; (2) fly straight only when a body-sized shape cast
    (`cast_motion`) is clear, not just a ray; (3) when the drone is inside a solid grid
    cell, plan from the nearest open neighbour. The drone now reaches and hits the player
    at ~frame 650. All 7 gameplay tests pass.
