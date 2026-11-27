# gdctl-core — CLI skeleton, editor bridge, project and scene commands

## Checklist

- [x] `tools/gdctl/` Deno CLI: entry point, `gdctl` shim, argument parsing, output formatting, exit codes
- [x] `addons/agent_bridge/` editor plugin: request/response transport, inert unless invoked
- [x] Enable the plugin in `project.godot`; commit the one-time `project.godot` normalization the headless editor applies
- [x] Commands: `project info|inputs|layers`, `scene tree|get|set|add|remove`, `check`
- [x] Deno tests against a temp copy of this project (`tools/gdctl/tests/`)
- [x] `CLAUDE.md`: a `gdctl` section (how to run it, the command list, the value syntax)
- [x] Existing gameplay tests still pass (`godot --headless --fixed-fps 60 -s tests/run_tests.gd`)

## Goal

A CLI agents use instead of hand-editing Godot text formats, with no parsers of our own:
every read and write goes through Godot itself. This plan builds the transport and the
conventions every later `gdctl` plan reuses, plus the project and scene commands.

## Settled decisions (do not revisit)

- **Godot does the parsing.** The CLI never parses `.tscn`, `.tres` or `project.godot`.
  It sends a request to Godot and formats Godot's answer.
- **Writes go through the headless editor and save to the same path.** Verified: saving
  from a plain `godot -s` script drops UIDs and regenerates `ext_resource` ids; saving
  from editor context to the same path keeps them, and the diff is only the intended
  change plus the editor's own normalization (`uid=`, `unique_id=`). So the bridge is an
  `EditorPlugin`, not a `-s` script.
- **One-shot.** Each command launches `godot --headless --editor`, runs one request, quits.
  A persistent server is out of scope (see "Not in this plan"); keep the request handling
  independent of the transport so it could be added later.

## Existing touchpoints

- `project.godot` — gains `[editor_plugins] enabled=PackedStringArray("res://addons/agent_bridge/plugin.cfg")`.
  The first headless-editor run rewrites `project.godot` into Godot's canonical form
  (e.g. input events expanded to every field). That is expected; commit it once with this
  plan so later diffs are clean.
- `tests/run_tests.gd` — the existing headless test runner. **Not modified.** It must
  keep passing with the plugin enabled.
- `CLAUDE.md` — add the `gdctl` section; keep the existing "Verify changes" commands.

## Contracts

### Layout

```
tools/gdctl/
  gdctl            # bash shim: exec deno run -A "$(dirname "$0")/main.ts" "$@"
  main.ts          # entry: parse args, dispatch, print, exit
  deno.json
  tests/
addons/agent_bridge/
  plugin.cfg
  plugin.gd        # EditorPlugin: reads request, dispatches, writes response, quits
  commands/        # one script per command group (project.gd, scene.gd, …)
```

Invocation from the repo root: `tools/gdctl/gdctl <group> <command> [args]`. The CLI finds
the project by walking up from the current directory to the nearest `project.godot`.

### Transport (CLI ⇄ bridge)

1. The CLI writes a request file to a fresh temp dir:
   `{"command": "<group>.<command>", "args": { … }}`.
2. It runs `godot --headless --editor --path <project>` with env
   `GDCTL_REQUEST=<request path>` and `GDCTL_RESPONSE=<response path>`, timeout 120 s.
3. `plugin.gd`, on `_enter_tree`, does **nothing** unless `GDCTL_REQUEST` is set — the
   plugin is enabled for everyone who opens the editor, so it must be inert in normal use.
   When set, it defers until the editor filesystem scan finishes, runs the command, writes
   the response file, and calls `get_tree().quit()`.
4. Response: `{"ok": true, "result": <any>}` or
   `{"ok": false, "error": {"code": "<kebab-case>", "message": "<text>"}}`.
5. A missing or unparseable response file is an error: the CLI prints the last 20 lines of
   Godot's output to stderr and exits 1.

Godot's own stdout is never parsed (it carries the banner, warnings and import noise).

### Output conventions (all `gdctl` commands, including later plans)

- **Default output is line-oriented text for agents.** First line `OK` plus summary
  `key=value` pairs, then one record per line with a stable leading key (node path, cell
  coordinate, frame number). Uniform records may be printed as an aligned table with a
  single header line.
- **`--json`** on every command prints the bridge's `result` as JSON instead.
- **Errors:** `ERR <code> <message>` on stderr. Script errors use compiler format:
  `error res://path.gd:42: <message>`.
- **Exit codes:** 0 ok, 1 error, 2 malformed invocation (unknown command/flag, missing
  argument) — the same scheme as `agentsprite`.
- **Truncation:** lists longer than `--limit` (default 200) end with
  `... <n> more (--limit)`.

### Value syntax

Values are printed with GDScript's `var_to_str` and parsed with `str_to_var` — Godot's
own literal syntax (`Vector2(-420, 200)`, `NodePath("../TileMapLayer")`,
`"res://enemies/drone.tscn"`, `true`, `5`). Verified to round-trip. Anything copied from
`gdctl` output can be pasted into a `set` unchanged. Resources print as their `res://`
path; writing a resource property takes a quoted `res://` path and the bridge `load()`s it.

### Commands

| Command | Reads/writes | Output records |
|---|---|---|
| `project info` | read | `name=`, `main_scene=`, `godot=`, `renderer=`, autoloads, enabled plugins |
| `project inputs` | read | one line per action: `<action> deadzone=<f> events=<human-readable list>` (e.g. `Key A`, `Key Left`, `Joy Button 0`, `Joy Axis 0-`) |
| `project layers` | read | one line per named 2D physics layer: `<n> <name> bit=<value>` |
| `scene tree <scene> [--resolved]` | read | indented tree: `<name>  <type or <instance.tscn>>  <overridden props as k=v>` |
| `scene get <scene> <node> [<prop>]` | read | one `prop=value` line per property (all stored props, or one) |
| `scene set <scene> <node> <prop>=<value>...` | write | `OK set=<n>`, then the new values |
| `scene add <scene> <parent> --name <n> (--type <Class> \| --instance <res://…>) [<prop>=<value>...]` | write | `OK added=<node path>` |
| `scene remove <scene> <node>` | write | `OK removed=<node path>` |
| `check [<path>...]` | read | one line per error in compiler format; `OK checked=<n> errors=<n>` |

- `<scene>` is a project path (`level1.tscn` or `res://level1.tscn`); `<node>` is a path
  relative to the scene root (`.`, `Player`, `Player/Camera2D`).
- **`scene tree` without `--resolved`** reports the scene file as authored, from
  `PackedScene.get_state()` (`SceneState`): nodes defined in this file, instanced scenes
  shown as `<path.tscn>`, only the properties this file overrides. **With `--resolved`**
  it instantiates the scene and reports effective values. Neither ever writes.
- **Writes** instantiate with `PackedScene.GEN_EDIT_STATE_INSTANCE`, modify, `pack()` back
  into the loaded `PackedScene`, and `ResourceSaver.save()` to the same path (the verified
  recipe). A set on a property the node doesn't have is error `unknown-property`; a node
  path that doesn't exist is `unknown-node`.
- **`check`** does not need the editor: run `godot --headless --check-only -s <file>` per
  `.gd` file (default: every `.gd` under the project, skipping `addons/` and `.godot/`),
  and reformat Godot's `SCRIPT ERROR: Parse Error: … at: GDScript::reload (res://…:N)`
  lines into compiler format.

## Concept boundaries

- **`gdctl`** is the CLI's name. It is not the `.gd` file extension or "GDScript"; never
  name it `gd`.
- **`addons/agent_bridge/` (EditorPlugin, editor context)** vs **`tests/run_tests.gd`
  (`-s` SceneTree script, runtime)** vs **the runtime runner in the `gdctl-run` plan (also
  `-s`)**. Only the editor plugin may write files.
- **Authored vs resolved** scene views — see `scene tree`. Edits always apply to the
  authored file.
- **`agentsprite`** is the image tool; `gdctl` never reads or writes images itself in this
  plan.

## Validation

- `deno test -A tools/gdctl/tests/` — each test copies the project (including `.godot/`, so
  no re-import) to a temp dir and runs the real CLI against the copy:
  - `project inputs` lists `move_left`, `move_right`, `jump`, `run` with their keys.
  - `scene tree level1.tscn` shows `Player <player/player.tscn> position=Vector2(-420, 200)`.
  - `scene set level1.tscn Drone position=Vector2(1, 2)` then `git diff` (in the copy) shows
    exactly that line changed apart from first-save normalization.
  - Round-trip: a value printed by `scene get` is accepted unchanged by `scene set`.
  - `scene add` + `scene remove` restore the file byte-for-byte after the first
    normalizing save.
  - Errors: unknown node, unknown property, unparseable value each exit 1 with the right
    code; an unknown flag exits 2.
  - `check` on the project reports `errors=0`; on a copy with a broken script it reports
    the file and line and exits 1.
  - Opening the project normally (no `GDCTL_REQUEST`) runs no command and writes nothing.
- Gameplay tests still pass.

## .gitignore

Nothing new. Temp request/response files live in the OS temp dir.

## Deviations (recorded during implementation)

- **No `project.godot` normalization happened.** With Godot 4.7.2, neither the headless
  editor nor `--import` rewrote `project.godot`; the only change committed is the new
  `[editor_plugins]` section.
- **Extra files** beyond the layout sketch: `addons/agent_bridge/dispatcher.gd` (request
  routing, independent of the file transport) and `commands/common.gd` (responses, value
  syntax); the CLI is split into `cli.ts` (registry + arg parsing), `bridge.ts`
  (transport, project lookup), `output.ts` (conventions) and `commands/*.ts`. `GODOT` env
  overrides the binary.
- **`scene get` without `<prop>`** prints stored props that differ from their default;
  `--all` (new flag) prints every stored prop. `scene tree --resolved` uses the same
  non-default filter.
- **Node references** (exported `Node` properties stored via `node_paths`) print as a
  `NodePath` relative to the node, and `set` resolves a `NodePath` for them, so they
  round-trip like other values.
- **`scene tree` abbreviates** values longer than 80 chars as `<Type N chars>`
  (e.g. `tile_map_data`); `scene get` and `--json` print them whole.
- **Writes refuse nodes owned by an instanced scene** (error `not-editable`), since
  `pack()` would silently drop the change; edit the instanced scene instead.
- **`check` with errors** prints the compiler-format lines on stdout and
  `ERR script-errors checked=<n> errors=<n>` on stderr (no `OK` line), exit 1.
- **`project inputs`** omits Godot's built-in `ui_*` actions unless the project overrides them.

## Not in this plan

- Persistent editor server (faster calls); the transport is kept swappable for it.
- GDScript language server integration and `docs` lookup.
- Tile maps, runtime runs, screenshots, assets — the later `gdctl-*` plans.
