# gdcli-runtime-solid: what physics has after a scene runs, as a cell grid

## Checklist

- [x] `run <scene> --solid <scene-node>[@<rect>] [--mask <layers>]`: after the run, a `#` / `+` / `.` grid of the physics space
- [x] Fixture: a test scene that adds a `StaticBody2D` in `_ready`, on a layer of its own
- [x] Tests for each case below
- [x] README (the `run` row and a note under `tilemap solid`) and the skill ("what collides")
- [x] Verify on handheld-games' `games/mantle-godot`: a region where `tilemap solid` shows a gap that the tile-shape bridges close shows it closed

## Goal

`tilemap solid` reports a TileSet's collision polygons, nothing else. Games build collision
when the scene runs: mantle-godot bridges tile shapes to their blocking neighbours and adds
bodies for doors and switches, so `tilemap solid` shows a leaking map where the game is
sealed. An agent asking "can this body get through here" needs the physics space after
`_ready`, filtered by the layers that stop that body.

## Settled decisions (2026-11-27, with the user)

- **A `run` flag, per cell, with a collision mask.** Not a finer-than-cell grid: `+`
  already says "something partial here", and `tilemap cell` / a narrower `--rect` answer
  the detail.
- **Same grid as `tilemap solid`**, so the two can be read side by side.
- **Anything that collides counts**, not only tiles: static, kinematic and rigid bodies and
  TileMapLayer collision. Areas don't (they don't block).

## Existing touchpoints

- `gdcli/addon/agent_bridge/runtime_runner.gd`: `_run` (frames, watches, evals, shots); the grid
  is taken after the last frame, like the last watch sample.
- `gdcli/commands/run.ts`: the `run` flags and output.
- `gdcli/commands/tilemap.ts`: `renderSolid` (the grid printer; reuse it).
- `gdcli/addon/agent_bridge/commands/tilemap.gd`: `_solidity` (TileSet coverage; editor side,
  not reused at run time).

## Contracts

### `run ... --solid <node>[@x,y,w,h] [--mask <layers>]`

- `<node>` is a `TileMapLayer` (relative to the scene root, like `--watch`) and names the
  grid: its cell size and cell coordinates. `@x,y,w,h` is a rect in its cells; without it,
  the layer's used rect (refused, `region-too-large`, beyond 200×200 cells, as
  `tilemap solid`).
- `--mask` takes physics layer numbers, `1,3`, or names from `project layers`
  (`world,walls`); default: every layer. A body counts when its `collision_layer` meets
  the mask.
- For each cell, after the last frame: **`#`** when the cell's box is fully covered by
  colliding shapes, **`+`** when partly, **`.`** when not. Coverage is sampled on a grid
  inside the cell (at least 4×4 points, the exact count left to the implementer)
  through `PhysicsDirectSpaceState2D` queries, in the layer's global transform.
- Output, after `run`'s existing records: `solid origin=<x>,<y> size=<w>x<h> mask=<mask
  or all>`, then the rows (`renderSolid`'s format), then
  `solid full=<n> partial=<n> none=<n>`. With `--json`, `"solid": {"rect", "mask",
  "cells": [{"cell": [x, y], "solid": "full"|"partial"|"none"}]}`.
- Works headless (no display needed). `--frames` defaults as today; the grid reflects the
  state after the last frame, so `--frames 1` reads it right after `_ready`.
- Errors: `unknown-node` (no such node), `not-a-tilemap`, `unknown-layer` (a `--mask` name
  that `project layers` doesn't have).

## Concept boundaries

- **`tilemap solid`** (editor side, TileSet polygons only, no run) vs **`run --solid`**
  (run time, the physics space). Both print `#` / `+` / `.`; say which in docs and output
  (`solid ... mask=` only appears for the run-time one).
- **`--mask`** filters bodies by their `collision_layer`; it is not a body's own
  `collision_mask`.

## Validation

- `deno test -A gdcli/tests/run_test.ts` passes, with tests for: the fixture's scene with a
  body added in `_ready` shows it in `run --solid` and not in `tilemap solid`; `--mask`
  with that body's layer shows only it, with another layer hides it; a name from
  `project layers` works as a mask; the errors above; `--json`.
- From `games/mantle-godot`: on a region with trees in a row, `tilemap solid` shows `+`
  cells and `run --solid` shows them as `#` (bridged); the pilot-only vent layer is `.`
  under a pilot's mask and `#` under the mech's (names from `gdcli project layers`).

## .gitignore

Nothing new.

## Implementation notes (2026-11-27)

- 6×6 point queries per cell (`SOLID_SAMPLES` in `runtime_runner.gd`), at sub-cell centres.
- The 200×200 cap (`region-too-large`) applies to an explicit `@x,y,w,h` too, not only the
  used rect. The node is looked up after the last frame, so a layer made in code counts.
- `mask=` (and `--json`'s `mask`) prints the resolved layer numbers (`1,5`) or `all`.
- Fixture: `fixtures/platformer/tests/runtime_solid.tscn` (+ `.gd`) and a fifth named layer,
  `gates`, in the fixture's `project.godot`. BRIDGE_VERSION 3 (the runner's request gained
  `solid`); both users ran `gdcli addon sync`.
- mantle-godot: `regions/overworld.tscn`, `Tall@3,6,30,3`: `tilemap solid` row 7 is
  `+...###+++#######+++…` (trees, partial), `run --solid` is `+...#####…#` (bridged). Vent at
  (10,2)-(10,3): `.` under the pilot's mask (`wall,gap,barrier,bodies,strider`), `#` under
  the mech's (`wall,vent,gap,barrier,strider`).
