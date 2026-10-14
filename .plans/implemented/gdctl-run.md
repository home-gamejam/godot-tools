# gdctl-run — run a scene with scripted input, watch values, take screenshots

## Checklist

- [x] `addons/agent_bridge/runtime_runner.gd`: a `-s` SceneTree script driven by a request file
- [x] `gdctl run` and `gdctl shot` commands in `tools/gdctl/`
- [x] Input timeline parser + validation
- [x] Rendered mode: start the virtual display with `xvfb-ensure`, capture frames
- [x] `gdctl test`: wrap `tests/run_tests.gd` with gdctl's output conventions
- [x] Deno tests (`tools/gdctl/tests/run_test.ts`)
- [x] `CLAUDE.md`: replace the raw `--write-movie` recipe with `gdctl shot` / `gdctl run`

**Depends on:** `gdctl-core` (CLI skeleton, output conventions, value syntax).

## Goal

Replace the throwaway debug scripts written during development (print positions every N
frames, check line of sight, look at a frame) with one command. This was the main debugging
loop for every bug found so far: bullets passing through tiles, the drone stuck on a
platform, the spawn under a platform.

## Existing touchpoints

- `tests/run_tests.gd` — existing test runner. **Not modified**; `gdctl test` runs it and
  reformats its output.
- `CLAUDE.md` — the "To look at the game" recipe (raw `godot --write-movie`) is replaced
  by `gdctl shot`.
- The `xvfb` devcontainer Feature — provides `xvfb-ensure` (prints one line,
  `export DISPLAY=":N"`, starting or reusing a display). Already installed.

## Contracts

### Runner (not an editor plugin)

`addons/agent_bridge/runtime_runner.gd` extends `SceneTree`. The CLI runs:

- **Headless mode** (no screenshots requested):
  `godot --headless --fixed-fps 60 --path <project> -s res://addons/agent_bridge/runtime_runner.gd`
- **Rendered mode** (any `--shot*` flag, or the `shot` command): first `xvfb-ensure` (parse
  its `export DISPLAY=` line, pass `DISPLAY` in the child env), then
  `godot --rendering-driver opengl3 --audio-driver Dummy --fixed-fps 60 --path <project> -s …`.
  **Never `--headless` in rendered mode** — it forces the dummy renderer.

Env `GDCTL_REQUEST` / `GDCTL_RESPONSE` and the response envelope are the same as
`gdctl-core`'s transport. The runner never saves resources or scenes.

Request:

```json
{
  "scene": "res://level1.tscn",
  "frames": 300,
  "inputs": [{ "from": 0, "to": 59, "action": "move_right" }],
  "watch": ["Player:global_position", "Player:health"],
  "every": 30,
  "eval": [{ "frame": 120, "expr": "Drone._has_line_of_sight(Drone._aim_point())" }],
  "shots": [0, 60, 120],
  "debug_collisions": false,
  "out_dir": "/tmp/gdctl/shots-<timestamp>",
  "stop_when": "Player:health < 5"
}
```

Runner behaviour:

- Instantiates the scene under `root`, sets `debug_collisions_hint` if requested, then
  steps physics frames (`await physics_frame`), frame 0 being the first after the scene
  enters the tree.
- **Inputs:** at the start of each frame, `Input.action_press` every action whose range
  covers the frame and `Input.action_release` every action whose range ended the frame
  before. Release everything at the end.
- **Watch:** `<NodePath>:<property>` relative to the scene root. Sampled at frame 0, every
  `every` frames, and the last frame. A missing node or property is recorded as
  `<missing>` for that sample, not a failure.
- **Eval:** an `Expression` evaluated with the scene root as base instance at the given
  frame. Parse or execution failure is recorded as an error string for that entry.
- **Shots:** at each listed frame, `await RenderingServer.frame_post_draw`, then
  `root.get_texture().get_image().save_png(<out_dir>/frame-<NNNNN>.png)`. Verified to
  work from a `-s` script under `xvfb-ensure`, including the collision overlay.
- **`stop_when`:** an `Expression` checked every frame; when it becomes true, take a final
  sample and screenshot (if in rendered mode) and stop early.
- Response `result`:
  `{"frames_run": n, "stopped_by": "frames"|"stop_when", "samples": [{"frame": n, "values": {"<watch>": "<var_to_str>"}}], "evals": [...], "shots": [{"frame": n, "path": "..."}]}`.

### CLI

```
gdctl run <scene> [--frames N] [--input <spec>] [--watch <a,b,…>] [--every K]
                  [--eval <frame>:<expr>]... [--stop-when <expr>]
                  [--shot <f1,f2,…> | --shot-every K] [--debug-collisions] [--out <dir>]
gdctl shot <scene> [--frame N] [--input <spec>] [--debug-collisions] [--out <path.png>]
gdctl test
```

- **Input spec:** space-separated `<from>[-<to>]:<action>[+<action>…]`, frames inclusive,
  e.g. `"0-59:move_right 20:jump 60-119:move_right+run"`. A single frame means pressed for
  that frame only. Unknown actions (not in `InputMap`) are error `unknown-action`, exit 1.
- **`run` text output:** `OK frames=<n> stopped_by=<…>`, then a table with header
  `frame <watch1> <watch2> …` and one row per sample, values in Godot literal syntax; then
  `eval frame=<n> expr=<…> value=<…>` lines; then `shot frame=<n> path=<…>` lines.
- **`shot`** is `run` with one screenshot at `--frame` (default 30) and no watch table;
  prints `OK path=<png>`. Default `--out` is under the OS temp dir, never inside the
  project (Godot would import it).
- **`test`** runs `godot --headless --fixed-fps 60 -s tests/run_tests.gd` and prints
  `ok`/`FAIL` lines and failures unchanged, with an `OK passed=<n> failed=<n>` summary line;
  exit 1 on any failure.

## Concept boundaries

- **`runtime_runner.gd` (runtime, reads only)** vs **`addons/agent_bridge/plugin.gd`
  (editor, may write)**. Both use the `GDCTL_*` env names. A run must never change a file
  in the project.
- **`--write-movie`** (Godot writes every frame) is not used; the runner saves only the
  requested frames.
- **`xvfb-ensure`** (persistent shared display, used here) vs **`xvfb-run`** (one throwaway
  server per command).

## Validation

- `deno test -A tools/gdctl/tests/run_test.ts`, against a temp copy of the project:
  - `run level1.tscn --frames 90 --watch Player:global_position --every 30` shows the player
    settling at y≈216 (on the floor).
  - `--input "0-59:move_right+run"` moves the player right by more than 100 px by frame 60.
  - `--stop-when "Player.health < 5"` on the default level stops before 600 frames (the
    drone hits the player).
  - `shot level1.tscn` writes a 1152×648 PNG, and `agentsprite image compare` against a
    second `shot` of the same frame reports `identical=true` (`--fixed-fps` makes runs
    deterministic). If that turns out to be false, record why in this plan; don't loosen
    the check silently.
  - Unknown action and unknown scene exit 1; a malformed input spec exits 2.
  - The project copy has no modified files after any `run`.
- `gdctl test` reports `passed=7 failed=0` on the current suite.

## .gitignore

Nothing — default outputs go to the OS temp dir.

## Not in this plan

- Screenshot baselines / visual regression (`agentsprite image compare` makes this a small
  follow-on).
- A persistent game process that accepts commands while running.
- Migrating `tests/run_tests.gd` to a framework (GUT, gdUnit4).

## Deviations (recorded during implementation)

- **Expressions bind scene nodes by name.** Godot's `Expression` with the scene root as
  base instance cannot resolve `Player` in `Player.health < 5` ("Invalid named index").
  The runner binds every scene node whose name is a valid identifier as an expression
  input (shallowest first), so `eval` / `stop_when` use `Player.health`, `Drone._aim_point()`.
  The request example's `"Player:health < 5"` (watch syntax) is not an expression; the
  validation's `Player.health < 5` form is what works.
- **Frame timing:** inputs for frame `f` are applied, then `await physics_frame` +
  `await process_frame`; samples / evals / `stop_when` / shots observe the state after
  step `f`, and a shot additionally awaits `frame_post_draw` of that same iteration.
- **Watch** also accepts sub-properties (`Player:global_position:x`, via `get_indexed`).
  Evals scheduled at or after an early stop are reported with `error="not reached …"`.
- **Defaults not in the contract:** `run --frames 300`, `--every 30`. `--out` on `run`
  requires a `--shot*` flag. A `--shot` frame `>= --frames` is a usage error (exit 2).
  `shot --out` copies the PNG there and removes the temp dir.
- **Errors beyond the contract:** malformed `--stop-when` is `bad-expression` (exit 1);
  `--eval` without `<frame>:` exits 2.
- **`gdctl test` on failure** follows `check`'s convention: `ok`/`FAIL` lines and failure
  messages on stdout, `ERR test-failures passed=<n> failed=<n>` on stderr, exit 1 (no
  `OK` line). A run that never prints `N failure(s)` is `ERR tests-crashed` with Godot's
  last lines.
- **Shared code:** `bridge.ts` gained `exchange()` (the request/response transport, now
  used by both `callBridge` and the runner); `cli.ts` gained a repeatable `"list"` flag
  kind (for `--eval`) and `Invocation.command`; the core tests' helpers moved to
  `tools/gdctl/tests/helpers.ts` so `run_test.ts` reuses them.
- **Determinism held:** two `shot level1.tscn` runs compare `identical=true`.
