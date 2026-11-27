# gdctl-test-runner: `gdctl test` for projects whose tests aren't `tests/run_tests.gd`

## Checklist

- [ ] Settle the open question below with the user
- [ ] `gdctl test` runs the project's own suite, found without game knowledge in the CLI
- [ ] Tests against the fixture (its suite still runs with no configuration)
- [ ] README and skill

## Goal

`gdctl test` runs the fixed `res://tests/run_tests.gd` with `--fixed-fps 60` and reads its
`ok <test>` / `FAIL <test>` lines (`parseTestOutput` in `gdctl/commands/run.ts`). That is
space-platformer-2's convention. Other projects differ: mantle-godot runs its scene with
`-- --test=res://tests/smoke.gd` (a test object driven by the game's own loop) and has
several suites (`smoke`, `combat`, `shot`).

## Open question (blocks this plan)

**How does a project tell gdctl about its tests?** Options:

1. A flag only: `gdctl test [--script <res://…>] [-- <user args>]`, default
   `res://tests/run_tests.gd`. Nothing to configure, but each project's docs carry the
   command line.
2. A `gdctl.json` at the project root naming suites:
   `{"tests": {"smoke": {"scene": "res://main.tscn", "args": ["--test=res://tests/smoke.gd"]}}}`,
   run as `gdctl test [<suite>]`.
3. A project setting under `gdctl/` in `project.godot`, read through Godot.

And: is the `ok` / `FAIL` line format the contract every suite must print, or does gdctl
fall back to the exit code and the tail of the output?

## Existing touchpoints

- `gdctl/commands/run.ts`: the `test` command and `parseTestOutput`.
- `tests/fixture/tests/run_tests.gd`: the fixture's suite (the `ok` / `FAIL` format).
- `gdctl/tests/run_test.ts`: the `test` tests.

## Contracts

Decided with the open question.

## Validation

- The fixture's suite runs as today with no configuration.
- mantle-godot's smoke suite runs through `gdctl test` and fails when a check fails.
