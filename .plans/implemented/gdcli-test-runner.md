# gdcli-test-runner: `gdcli test` runs a project's named suites

## Checklist

- [x] `gdcli.json` at the project root, read by the CLI (it's gdcli's own file, not Godot's)
- [x] `gdcli test [<suite>...]`: the named suites, or every suite; with no `gdcli.json`, today's `res://tests/run_tests.gd`
- [x] Result from `ok` / `FAIL` lines when a suite prints them, else from Godot's exit code
- [x] Fixture: a `gdcli.json` with two suites (one with lines, one exit-code only) in a test copy; the fixture's own default suite still runs with no file
- [x] Tests for each case below
- [x] README (the `test` row, a `gdcli.json` section) and the skill
- [x] handheld-games' `games/mantle-godot`: a `gdcli.json` for its suites (`smoke`, `combat`, `shot`), checked with `gdcli test smoke`; its README says so

## Goal

`gdcli test` always runs `res://tests/run_tests.gd` (`--fixed-fps 60`, as a `-s` script)
and reads its `ok <test>` / `FAIL <test>` lines. That's space-platformer-2's convention.
Mantle runs its main scene with `-- --test=res://tests/smoke.gd` and has several suites.
After this plan a project names its suites once, and `gdcli test` runs them the same way
everywhere.

## Settled decisions (2026-11-27, with the user)

- **Suites are named in a `gdcli.json` at the project root**, beside `project.godot`.
  Not flags only, and not a project setting.
- **No `gdcli.json` means today's behaviour:** one suite, `res://tests/run_tests.gd`.
- **The `ok` / `FAIL` lines are optional.** When a suite prints them they give the
  per-test results; when it prints none, pass or fail is Godot's exit code, with the tail
  of the output on failure. Existing suites work unchanged.

## Existing touchpoints

- `gdcli/commands/run.ts`: the `test` command and `parseTestOutput` (the line format,
  `finished` from an `N failure(s)` line).
- `gdcli/bridge.ts`: `runGodot`, `findProject` (where `gdcli.json` is found: the same
  directory as `project.godot`).
- `fixtures/platformer/tests/run_tests.gd`: prints the line format.
- `gdcli/tests/run_test.ts`: "gdcli test reports the gameplay suite".
- `/workspaces/games/handheld-games/games/mantle-godot`: `main.gd` reads `--test=<script>`
  and `--frames=N` from the user args; its README lists the suites.

## Contracts

### `gdcli.json`

```jsonc
{
  "tests": {
    "<suite name>": {
      "script": "res://tests/run_tests.gd",   // run with -s ...
      // or
      "scene": "res://main.tscn",             // run this scene ...
      "args": ["--test=res://tests/smoke.gd"],// ... with these user args (after --)
      "timeout": 360,                         // seconds; optional, default 360
      "rendered": false                       // optional; true: on the display, not --headless
    }
  }
}
```

- Exactly one of `script` / `scene` per suite; `args` is optional for both.
- Suite names: `[a-z0-9-]+`. Suites run in the file's order.
- Godot is launched as `godot [--headless] --fixed-fps 60 --path <project>` then
  `-s <script>` or `<scene>`, then `-- <args...>` when `args` is set.
- A malformed file, an unknown key, or a suite with neither or both of `script` / `scene`
  is `ERR bad-config gdcli.json: <what>` (exit 1). Plain JSON; the example's comments
  are only for this plan.
- The file is for gdcli as a whole: later plans may add top-level keys besides `tests`.

### `gdcli test [<suite>...]`

- No names: every suite. Names: those, in the order given. An unknown name is
  `ERR unknown-suite <name> (suites: a, b)` (exit 2).
- **Per suite**, a header line `suite <name> ok|FAIL passed=<n> failed=<n>` (`passed=`
  and `failed=` only when the suite printed `ok` / `FAIL` lines), then its `ok` / `FAIL`
  lines and failure messages as today. A suite with no lines that fails adds the last 20
  lines of Godot's output.
- **A suite passes** when Godot exits 0 and no `FAIL` line was printed. A suite that
  printed lines but no `N failure(s)` line and exited non-zero is a crash
  (`suite <name> FAIL crashed`).
- **Summary:** first line `OK suites=<n> passed=<n> failed=0` when all pass; otherwise
  the lines and `ERR test-failures suites=<n> failed=<n>` on stderr, exit 1. `--json`:
  `{"suites": [{"name", "ok", "passed"?, "failed"?, "results": [...], "failures": [...], "tail"?}]}`.
- With no `gdcli.json` the one suite is named `default`. The output gains the `suite`
  header line; nothing else changes.

## Concept boundaries

- **`gdcli.json`** (the project's gdcli config) vs **`deno.json`** (this repo's Deno
  config) vs **`project.godot`** (Godot's; gdcli never parses it).
- **A suite** (a `gdcli.json` entry: one Godot launch) vs **a test** (one `ok` / `FAIL`
  line inside a suite).
- `gdcli test` runs a project's own suites; `deno test` runs gdcli's tests in this repo.

## Validation

- `deno test -A gdcli/tests/run_test.ts` passes, with tests for: no `gdcli.json` (the
  fixture's suite, as today, plus the header); two suites run in order; one named suite;
  an unknown suite (exit 2); a suite with no lines passing and failing on its exit code;
  a `FAIL` line failing a suite that exited 0; a bad `gdcli.json` (exit 1).
- From `games/mantle-godot`: `gdcli test smoke` passes; with a check in `tests/smoke.gd`
  broken on purpose it fails and shows the output's tail (then restore it).

## As built (2026-11-27)

- **Two more optional suite keys,** found from mantle: `env` (environment variables for
  the launch: mantle's tests pick their stage from `SMOKE_STAGE`, `COMBAT`, `SHOT_*`) and
  `realtime` (`true`: no `--fixed-fps 60`; mantle's smoke stages fail under fixed fps
  and pass in real time, as `scripts/smoke.sh` runs them). A rendered suite also gets
  `--rendering-driver opengl3 --audio-driver Dummy` and the display, as `run --shot` does.
- **Mantle's smoke is four launches** (`smoke.sh`'s stages share the save in `user://`),
  so its `gdcli.json` has `smoke-fresh`, `smoke-main`, `smoke-continue`, `smoke-jump`,
  `combat`, `shot` rather than one `smoke`; checked with `gdcli test smoke-fresh
  smoke-main smoke-continue smoke-jump` (and with a check in `tests/smoke.gd` broken on
  purpose: `suite smoke-main FAIL` and the output's tail). Its `  ok   <sentence>` lines
  aren't the one-word `ok <test>` format, so its suites are judged by exit code.
- **`runGodot` keeps stdout and stderr in the order written** (it used to append stderr
  after stdout), so a failed suite's tail shows a game's checks among its logs.
- A timed-out suite is `suite <name> FAIL timed-out` (`"error": "timed-out"` in
  `--json`; a crash is `"error": "crashed"`). An unknown suite is a `CommandError` with
  exit 2 (`CommandError` now takes an exit code).

## .gitignore

Nothing new. `gdcli.json` is committed in each project.
