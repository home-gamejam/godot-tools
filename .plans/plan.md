# Plans

Next: gdcli-pixel-art is implemented; the user decides when to release gdcli-v0.2.0 (then handheld-games' mantle-tile-table can start)

Plans for every tool in godot-tools, named `<tool>-<topic>.md`. Implement in the order
listed; each plan names what it depends on. Tools today: `gdcli` (`gdcli/`, a Deno CLI
driving its editor plugin `gdcli/addon/agent_bridge/`).

**History:** gdcli was built in `space-platformer-2` (2026-10) as `gdctl`, moved here on
2026-11-26 with its git history, and was renamed `gdcli` on 2026-11-27. The four
completed plans are kept as written there: read `gdctl` as `gdcli`, `tools/gdctl/` as
`gdcli/`, `addons/agent_bridge/` as `gdcli/addon/agent_bridge/`, and "this project" as
`fixtures/platformer/`.

**Users:** `/workspaces/games/space-platformer-2`, and `games/mantle-godot/` in
`/workspaces/games/handheld-games`. Gaps found from them go here as plans.

## Ready to Implement

| Order | Plan | Summary | Depends on |
|---|---|---|---|
| 2 | [gdcli-release](pending/gdcli-release.md) | `deno compile` binaries with the addon bundled, `gdcli --version`, a `curl \| bash` installer (`install.sh`, also `--from-source`), a tag-driven release workflow. Published on GitHub Releases of the public `home-gamejam/godot-tools` (MIT). Has a user step (create the repo). **`gdcli-v0.1.1` released 2026-11-29; skill uploaded to the Claude app; left: the user checks the install in a Claude Code cloud session** | 1 |
| 3 | [gdcli-pixel-art](pending/gdcli-pixel-art.md) | Art from scratch without Aseprite: `.sprite` text sprites (palette, grids, frame building: patch, shift, mirror, swap; animations) for `sprite build / check`, `sprite preview` contact sheets, `.tiles` tables for `tileset build` (`--check`), and `image compare / alpha` in pure TypeScript (no agentsprite for plain PNGs). BRIDGE_VERSION 4; ends with release `gdcli-v0.2.0`. **Implemented 2026-11-29 (tests green); left: the user releases `gdcli-v0.2.0` and re-uploads the skill** | 2 (release flow only) |

## Not Ready

| Plan | Summary | Blocked on |
|---|---|---|

## Completed

| Plan | Summary | Status |
|---|---|---|
| [gdcli-core](implemented/gdcli-core.md) | CLI skeleton, editor-bridge transport, output and value conventions, `project` / `scene` / `check` commands | ✅ Done |
| [gdcli-run](implemented/gdcli-run.md) | Run a scene with scripted input, watch values, eval, screenshots on the virtual display; `gdcli test` | ✅ Done |
| [gdcli-assets](implemented/gdcli-assets.md) | SpriteFrames from Aseprite tags with a drift check; tile collision and terrain bits from tile alpha; retire `tools/gen_level.py` | ✅ Done |
| [gdcli-tilemap](implemented/gdcli-tilemap.md) | Read tile maps (info, ASCII dump, solidity view, cell) and edit them (set, erase, terrain paint) | ✅ Done |
| [gdcli-addon](implemented/gdcli-addon.md) | `gdcli addon install / sync / status`; `BRIDGE_VERSION` check (`addon-outdated`); group help; both users switched over | ✅ Done |
| [gdcli-check-autoloads](implemented/gdcli-check-autoloads.md) | `check` compiles in the headless editor (`check.scripts`), so autoload names resolve; BRIDGE_VERSION 2 | ✅ Done |
| [gdcli-test-runner](implemented/gdcli-test-runner.md) | Suites in a project's `gdcli.json` (`script`/`scene`, `args`, `env`, `timeout`, `rendered`, `realtime`); `gdcli test [<suite>...]`; `ok`/`FAIL` lines optional (else the exit code); mantle's suites | ✅ Done |
| [gdcli-runtime-solid](implemented/gdcli-runtime-solid.md) | `run --solid <layer>[@rect] [--mask <layers>]`: the physics space after the run (bodies, bridges, TileMapLayer collision; not areas) as `tilemap solid`'s grid; fixture `tests/runtime_solid.tscn`; BRIDGE_VERSION 3 | ✅ Done |
| [gdcli-skill-install](implemented/gdcli-skill-install.md) | The skill and this repo mounted through `devc config` (in cockpit, the container the user works in); gdcli on PATH there; project docs trimmed to their specifics | ✅ Done |
