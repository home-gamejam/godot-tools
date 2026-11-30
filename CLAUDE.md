# godot-tools

Agent tooling for Godot 4 projects, one folder per tool. `README.md` lists the tools and
the layout; each tool's `README.md` has its reference and how to test it;
`.plans/plan.md` has what's built and what's next for all of them.

## Rules for every tool

- **No game knowledge in a tool**: no scene names, node names, input actions or asset
  paths in tool code. Game specifics live in `fixtures/` and in each game's own docs.
  Write every feature as if a project you haven't seen uses it next.
- **Tests run against `fixtures/`**, never a real game. Change a fixture only to give a
  test something to read, and keep its own gameplay tests passing. A new kind of project
  to test against is a new fixture, not edits that bend an existing one.
- **A new tool** gets `<tool>/` with a `README.md`, an entry in the root README's tools
  table, a skill in `skills/<skill-name>/` once it's usable (written to the
  `skill-authoring` skill, named noun-verb to match its folder, e.g. gdcli's
  `godot-project-editing`), and plans named `<tool>-*.md`.
  Releasing it: a name in `install.sh`'s `TOOLS`, a `--version` flag, a
  `release-<tool>.yml` and `<tool>-v*` tags; the installer is shared.
- **Keep the docs in step**: a tool's README and its skill change with its commands.

## gdcli

`gdcli/` (Deno CLI) driving its editor plugin `gdcli/addon/agent_bridge/` (GDScript).

- **Godot does the parsing.** The CLI never parses `.tscn`, `.tres` or `project.godot`;
  it sends a request to Godot and formats the answer. Only the editor plugin writes
  files, and it saves to the same path (that keeps UIDs and `ext_resource` ids).
- **Output conventions** (`gdcli/output.ts`, every command): `OK k=v ...` then one record
  per line; `--json`; `ERR <code> <message>` on stderr; exit 0 ok, 1 error, 2 bad
  invocation; `--limit`. Values in Godot literal syntax that round-trips through `set`.
- **The CLI and the addon change together.** A change to a request's shape touches both
  `gdcli/commands/<group>.ts` and `gdcli/addon/agent_bridge/commands/<group>.gd`, in one
  commit. Projects carry a copy of the addon at `addons/agent_bridge/`, so say in the
  commit when they need to re-copy it.
- Keep `gdcli/README.md`'s command table and `skills/godot-project-editing/SKILL.md` in step with
  `gdcli --help`.
- **Releasing:** bump `GDCLI_VERSION` in `gdcli/version.ts` (semver; separate from
  `BRIDGE_VERSION`), commit, then tag `gdcli-v<version>` and push the tag (ask first).
  `.github/workflows/release-gdcli.yml` builds, publishes that release and moves the
  rolling `gdcli-latest` pre-release, which `install.sh` installs by default. Check
  `deno task build` locally first. Skills aren't released: a skill change needs no
  version bump, but tell the user to re-upload it in the Claude app (the uploaded copy
  doesn't follow the repo; root README "Install").
- Named `gdctl` until 2026-11-27: older commits and the completed plans' history say so.

## Plans

Plans live in `.plans/` (see the `plan-orchestrating` skill). Commit directly on `main`;
don't push unless asked.
