# godot-tools

Agent tooling for Godot 4 projects: `gdctl` (Deno CLI, `gdctl/`) driving the editor plugin
`addons/agent_bridge/` (GDScript). `README.md` has the layout, the command reference and
how to run the tests; `.plans/plan.md` has what's built and what's next.

## Rules

- **Godot does the parsing.** The CLI never parses `.tscn`, `.tres` or `project.godot`;
  it sends a request to Godot and formats the answer. Only the editor plugin writes
  files, and it saves to the same path (that keeps UIDs and `ext_resource` ids).
- **No game knowledge in `gdctl/` or `addons/`**: no scene names, node names, input
  actions or asset paths in command code. Game specifics live in `tests/fixture/` and
  in each game's own docs. Write every command as if a project you haven't seen uses it
  next.
- **Output conventions** (`output.ts`, every command): `OK k=v ...` then one record per
  line; `--json`; `ERR <code> <message>` on stderr; exit 0 ok, 1 error, 2 bad
  invocation; `--limit`. Values in Godot literal syntax that round-trips through `set`.
- **The CLI and the addon change together.** A change to a request's shape touches both
  `gdctl/commands/<group>.ts` and `addons/agent_bridge/commands/<group>.gd`, in one
  commit. Projects carry a copy of the addon, so say in the commit when they need to
  re-copy it.
- **Tests run against `tests/fixture/`**, never a real game. Add a test for each command
  or flag. The fixture is a copy of space-platformer-2's game; change it only to give a
  test something to read, and keep its gameplay tests (`tests/run_tests.gd`) passing.
- Keep `README.md`'s command table and `skills/gdctl/SKILL.md` in step with
  `gdctl --help` when commands change.

## Plans

Plans live in `.plans/` (see the `plan-orchestrating` skill). Commit directly on `main`;
don't push unless asked.
