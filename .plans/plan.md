# Plans

`gdctl` is the agent CLI for Godot 4 projects: `gdctl/` (Deno) driving
`addons/agent_bridge/` (GDScript). Godot does all parsing and saving; the CLI only sends
requests and formats answers. Implement in the order listed; each plan names what it
depends on.

**History:** the four completed plans were written and built in `space-platformer-2`
(2026-10), with the CLI at `tools/gdctl/` and the tests run against that game. They moved
here on 2026-11-26 with their git history: read `tools/gdctl/` in them as `gdctl/`, and
"this project" as `tests/fixture/`.

**Users:** `/workspaces/games/space-platformer-2`, and `games/mantle-godot/` in
`/workspaces/games/handheld-games`. Gaps found from them go here as plans.

## Ready to Implement

| Order | Plan | Summary | Depends on |
|---|---|---|---|
| 1 | [gdctl-install](pending/gdctl-install.md) | `install.sh` puts gdctl on PATH; `gdctl addon install / sync / status`; a bridge version check (`addon-outdated`); group help; both users switched over | — |
| 2 | [gdctl-check-autoloads](pending/gdctl-check-autoloads.md) | `check` resolves autoload names, so it works on projects built around autoloads (mantle-godot) | — |
| 3 | [gdctl-test-runner](pending/gdctl-test-runner.md) | Suites named in a project's `gdctl.json`; `gdctl test [<suite>...]`; `ok`/`FAIL` lines optional (else the exit code) | — |
| 4 | [gdctl-runtime-solid](pending/gdctl-runtime-solid.md) | `run --solid <layer>[@rect] [--mask <layers>]`: the physics space after the run as `tilemap solid`'s grid | — |
| 5 | [gdctl-skill-install](pending/gdctl-skill-install.md) | The skill and this repo mounted into each project's devcontainer through `devc config` (`devc:skills`, `devc:source`); project docs trimmed to their specifics. Has a user step (the picker, a rebuild) | 1–4 (so the skill describes what's built) |

## Not Ready

| Plan | Summary | Blocked on |
|---|---|---|

## Completed

| Plan | Summary | Status |
|---|---|---|
| [gdctl-core](implemented/gdctl-core.md) | CLI skeleton, editor-bridge transport, output and value conventions, `project` / `scene` / `check` commands | ✅ Done |
| [gdctl-run](implemented/gdctl-run.md) | Run a scene with scripted input, watch values, eval, screenshots on the virtual display; `gdctl test` | ✅ Done |
| [gdctl-assets](implemented/gdctl-assets.md) | SpriteFrames from Aseprite tags with a drift check; tile collision and terrain bits from tile alpha; retire `tools/gen_level.py` | ✅ Done |
| [gdctl-tilemap](implemented/gdctl-tilemap.md) | Read tile maps (info, ASCII dump, solidity view, cell) and edit them (set, erase, terrain paint) | ✅ Done |
