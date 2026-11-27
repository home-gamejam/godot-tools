# gdctl-test-runner: `gdctl test` runs a project's named suites

## Checklist

- [ ] `gdctl.json` at the project root, read by the CLI (it's gdctl's own file, not Godot's)
- [ ] `gdctl test [<suite>...]`: the named suites, or every suite; with no `gdctl.json`, today's `res://tests/run_tests.gd`
- [ ] Result from `ok` / `FAIL` lines when a suite prints them, else from Godot's exit code
- [ ] Fixture: a `gdctl.json` with two suites (one with lines, one exit-code only) in a test copy; the fixture's own default suite still runs with no file
- [ ] Tests for each case below
- [ ] README (the `test` row, a `gdctl.json` section) and the skill
- [ ] handheld-games' `games/mantle-godot`: a `gdctl.json` for its suites (`smoke`, `combat`, `shot`), checked with `gdctl test smoke`; its README says so

## Goal

`gdctl test` always runs `res://tests/run_tests.gd` (`--fixed-fps 60`, as a `-s` script)
and reads its `ok <test>` / `FAIL <test>` lines. That's space-platformer-2's convention.
Mantle runs its main scene with `-- --test=res://tests/smoke.gd` and has several suites.
After this plan a project names its suites once, and `gdctl test` runs them the same way
everywhere.

## Settled decisions (2026-11-27, with the user)

- **Suites are named in a `gdctl.json` at the project root**, beside `project.godot`.
  Not flags only, and not a project setting.
- **No `gdctl.json` means today's behaviour:** one suite, `res://tests/run_tests.gd`.
- **The `ok` / `FAIL` lines are optional.** When a suite prints them they give the
  per-test results; when it prints none, pass or fail is Godot's exit code, with the tail
  of the output on failure. Existing suites work unchanged.

## Existing touchpoints

- `gdctl/commands/run.ts`: the `test` command and `parseTestOutput` (the line format,
  `finished` from an `N failure(s)` line).
- `gdctl/bridge.ts`: `runGodot`, `findProject` (where `gdctl.json` is found: the same
  directory as `project.godot`).
- `tests/fixture/tests/run_tests.gd`: prints the line format.
- `gdctl/tests/run_test.ts`: "gdctl test reports the gameplay suite".
- `/workspaces/games/handheld-games/games/mantle-godot`: `main.gd` reads `--test=<script>`
  and `--frames=N` from the user args; its README lists the suites.

## Contracts

### `gdctl.json`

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
  is `ERR bad-config gdctl.json: <what>` (exit 1). Plain JSON; the example's comments
  are only for this plan.
- The file is for gdctl as a whole: later plans may add top-level keys besides `tests`.

### `gdctl test [<suite>...]`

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
- With no `gdctl.json` the one suite is named `default`. The output gains the `suite`
  header line; nothing else changes.

## Concept boundaries

- **`gdctl.json`** (the project's gdctl config) vs **`deno.json`** (this repo's Deno
  config) vs **`project.godot`** (Godot's; gdctl never parses it).
- **A suite** (a `gdctl.json` entry: one Godot launch) vs **a test** (one `ok` / `FAIL`
  line inside a suite).
- `gdctl test` runs a project's own suites; `deno test` runs gdctl's tests in this repo.

## Validation

- `deno test -A gdctl/tests/run_test.ts` passes, with tests for: no `gdctl.json` (the
  fixture's suite, as today, plus the header); two suites run in order; one named suite;
  an unknown suite (exit 2); a suite with no lines passing and failing on its exit code;
  a `FAIL` line failing a suite that exited 0; a bad `gdctl.json` (exit 1).
- From `games/mantle-godot`: `gdctl test smoke` passes; with a check in `tests/smoke.gd`
  broken on purpose it fails and shows the output's tail (then restore it).

## .gitignore

Nothing new. `gdctl.json` is committed in each project.
