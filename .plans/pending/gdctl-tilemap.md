# gdctl-tilemap — read and paint tile maps through Godot

## Checklist

- [ ] Bridge commands `tilemap.info|dump|solid|cell|set|erase|paint` in `addons/agent_bridge/commands/`
- [ ] CLI commands in `tools/gdctl/`, including the ASCII renderers
- [ ] Deno tests (`tools/gdctl/tests/tilemap_test.ts`)
- [ ] `CLAUDE.md`: tile map commands; note that level layout is edited with `gdctl tilemap` (or the editor), not scripts

**Depends on:** `gdctl-core`; `gdctl-assets` (terrain bits must be correct before `paint
--terrain` can work).

## Goal

Make tile maps readable and editable without decoding `tile_map_data` (a base64 binary
blob). During development the level could only be inspected by writing a decoder by hand,
and a spawn point under a platform was found by accident.

## Existing touchpoints

- `level1.tscn` → node `TileMapLayer` (the arena plus the original hand-painted chunk).
- `resources/tiles.tres` — after `gdctl-assets`, terrain set 0 (match corners) has complete
  peering bits and collision derived from the art.

## Contracts

Layer addressing: `<scene>:<node path>`, e.g. `level1.tscn:TileMapLayer`. Cells are
`x,y` in map coordinates; rectangles are `x,y,w,h` in cells. Every command that prints cells
also gives pixel positions where useful (`px=<x>,<y>` = the cell's centre in the layer's
coordinates, from `map_to_local`).

| Command | Writes | Output |
|---|---|---|
| `tilemap info <layer>` | no | `OK cells=<n> rect=<x,y,w,h> tile_size=<w>x<h> tileset=<res path>` |
| `tilemap dump <layer> [--rect …] [--format ascii\|cells]` | no | `ascii`: a character grid with a header line giving the origin cell, and a legend; `cells`: one `cell <x>,<y> source=<id> atlas=<ax>,<ay> alt=<n>` per cell |
| `tilemap solid <layer> [--rect …]` | no | ASCII grid of what physics sees: `#` cell fully covered by collision, `+` partly, `.` none |
| `tilemap cell <layer> <x>,<y>` | no | `cell <x>,<y> source= atlas= alt= px= solid=full\|partial\|none terrain=<set>:<n>\|none` |
| `tilemap set <layer> <x>,<y> <source>:<ax>,<ay>[:<alt>]` | yes | `OK set=1` |
| `tilemap erase <layer> --rect …` | yes | `OK erased=<n>` |
| `tilemap paint <layer> --terrain-set <n> --terrain <n> (--rect … \| --cells x,y;x,y…) [--erase]` | yes | `OK painted=<n> changed=<n>` |

- Reads use `TileMapLayer` APIs (`get_used_cells`, `get_cell_source_id`,
  `get_cell_atlas_coords`, `get_cell_alternative_tile`, `get_cell_tile_data`) on an
  instance of the scene; no decoding of `tile_map_data` anywhere.
- `solid` classifies a cell from its `TileData` collision polygons (layer 0): `full` when
  they cover the whole tile, `partial` when some, `none` otherwise.
- **`paint`** uses `set_cells_terrain_connect` so Godot's own terrain solver picks tiles and
  fixes up neighbours, exactly as the editor's terrain brush does. `--erase` removes the
  terrain from those cells and lets the solver re-fit the neighbours. `changed` counts every
  cell whose tile changed, including neighbours.
- Writes save through the editor bridge (same-path save, `gdctl-core`).
- ASCII `dump` legend: one character per distinct `(source, atlas, alt)` in the region,
  assigned in first-seen order, listed after the grid as `<char> = <source>:<ax>,<ay>[:<alt>]`.
  Empty cells are `.`.
- Rectangles larger than 200×200 cells require `--rect` to be given explicitly (error
  `region-too-large` otherwise) to keep output bounded.

## Concept boundaries

- **Map cells** (`x,y` integers) vs **pixel positions** (`px=`) vs **the corner-terrain
  vertex grid** that `gen_level.py` used (each solid vertex = a 16 px block centred on a cell
  corner). That vertex model is gone; `paint` works in cells and lets Godot's solver handle
  corners.
- **`tilemap solid`** (collision as physics sees it) vs **`tilemap dump`** (which tiles are
  placed). They differ for corner tiles that are only partly solid.

## Validation

- `deno test -A tools/gdctl/tests/tilemap_test.ts`, against a temp copy of the project:
  - `tilemap info level1.tscn:TileMapLayer` reports the current cell count (944 before any
    edits) and rect.
  - `tilemap solid` over the arena floor shows a solid band at the floor rows.
  - `tilemap cell` on a floor cell reports `solid=full`; on an air cell, no tile.
  - `set` then `cell` returns the set tile; `erase` removes it.
  - `paint --terrain-set 0 --terrain 0 --rect` on an empty 4×2 area produces tiles whose
    collision makes a solid 4×2-cell block (checked with `solid`) and whose atlas choices
    match what the editor's terrain brush picks (compare with a block painted in the
    editor and saved as a fixture, or with `set_cells_terrain_connect` called directly in
    a test script).
  - `paint --erase` on the same rect leaves the surrounding tiles consistent (no orphaned
    corner pieces).
- Gameplay tests still pass after a paint/erase round trip in the copy.

## .gitignore

Nothing.

## Not in this plan

- Multiple layers, tile map patterns, or scene-wide find/replace of tiles.
- Navigation layers and custom tile data.
