# Plans

`gdctl` is this project's agent CLI for Godot: `tools/gdctl/` (Deno) driving
`addons/agent_bridge/` (GDScript). Godot does all parsing and saving; the CLI only sends
requests and formats answers. Implement in the order listed — each plan names what it
depends on.

## Ready to Implement

| Order | Plan | Summary | Depends on |
|---|---|---|---|
| 2 | [gdctl-run](pending/gdctl-run.md) | Run a scene with scripted input, watch values, eval, screenshots on the virtual display; `gdctl test` | gdctl-core |
| 3 | [gdctl-assets](pending/gdctl-assets.md) | SpriteFrames from Aseprite tags with a drift check; tile collision and terrain bits from tile alpha; retire `tools/gen_level.py` | gdctl-core |
| 4 | [gdctl-tilemap](pending/gdctl-tilemap.md) | Read tile maps (info, ASCII dump, solidity view, cell) and edit them (set, erase, terrain paint) | gdctl-core, gdctl-assets |

## Not Ready

| Plan | Summary | Blocked on |
|---|---|---|

## Completed

| Plan | Summary | Status |
|---|---|---|
| [gdctl-core](implemented/gdctl-core.md) | CLI skeleton, editor-bridge transport, output and value conventions, `project` / `scene` / `check` commands | ✅ Done |
