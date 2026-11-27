# gdctl-runtime-solid: what physics sees when a scene builds collision at run time

## Checklist

- [ ] Settle the open question below with the user
- [ ] A way to see run-time collision as a grid, beside `tilemap solid`
- [ ] Tests against the fixture (a scene that adds collision in `_ready`)
- [ ] README and skill

## Goal

`tilemap solid` reports the TileSet's collision polygons. A game can build collision
itself when the scene runs: mantle-godot bridges tile shapes to their blocking neighbours
and adds bodies for doors and switches, so `tilemap solid` shows a map that leaks where the
running game doesn't. An agent checking "can the player get through here" needs what the
physics server has after the scene's `_ready`.

## Open question (blocks this plan)

**What should it report?** Options:

1. `run <scene> --solid <layer or rect>`: after N frames, sample the 2D physics space per
   cell (`intersect_shape` with a cell-sized box, by collision mask) and print the same
   `#` / `+` / `.` grid as `tilemap solid`. General: catches any body, not only tiles.
2. A per-mask view: `--mask <n>` so a project with mover-specific collision (pilot-only
   vents, gaps) can ask "what stops layer N".
3. Both.

And: cells, or a finer grid (half or quarter cells) for sub-cell shapes?

## Existing touchpoints

- `gdctl/commands/tilemap.ts` + `addons/agent_bridge/commands/tilemap.gd`: `solid`'s grid
  format and coverage logic.
- `gdctl/commands/run.ts` + `addons/agent_bridge/runtime_runner.gd`: the runtime side
  (frames, watches, evals).

## Contracts

Decided with the open question. The grid output matches `tilemap solid`'s
(`origin <x>,<y> size=<w>x<h>`, then rows of `#` / `+` / `.`).

## Validation

- On the fixture: a scene that adds a `StaticBody2D` in `_ready` shows it in the run-time
  grid and not in `tilemap solid`.
- On mantle-godot: a region whose `tilemap solid` shows a gap the game bridges shows it
  closed.
