# gdctl-install: gdctl on PATH, the addon installed and kept in step by the CLI

## Checklist

- [ ] `install.sh` at the repo root: links `gdctl/gdctl` into a bin dir on PATH
- [ ] `gdctl addon install`, `gdctl addon sync`, `gdctl addon status`
- [ ] A version stamp in the addon; every bridge call checks it (`addon-outdated`)
- [ ] Group help: `gdctl <group> --help` lists that group's commands
- [ ] Tests: the helper installs the addon with `gdctl addon install`; tests for each new command and the version check
- [ ] Docs: README "Using it in a project" rewritten around `install.sh` + `addon install`; the skill's "Before the first call"
- [ ] Switch both users over: space-platformer-2 and handheld-games' `games/mantle-godot` run `gdctl addon sync`, and their docs say `gdctl` instead of a path into this repo

## Goal

Today a project copies `addons/agent_bridge/` by hand and calls the CLI by its path in this
repo, and nothing notices when the two drift apart. After this plan, `gdctl` is a command
on PATH, it installs and updates the addon itself, and a stale addon is an error that says
how to fix it.

## Settled decisions

- **Each project keeps a committed copy of the addon.** Godot loads plugins only from
  `res://addons/`, and a game must open in the Godot editor on a machine without
  godot-tools (the Mac). No symlinks (they break across the devcontainer bind mount and in
  exports) and no git submodules.
- **The CLI is the source of truth for the addon.** It ships the addon from this repo's
  `addons/agent_bridge/` and writes it into projects; projects never edit their copy.
- **One version number for both**, a monotonically increasing integer (`BRIDGE_VERSION`),
  bumped whenever a request or response shape changes or the addon changes in a way a
  project must pick up. Not semver.

## Existing touchpoints

- `gdctl/gdctl`: the shim. Already resolves symlinks (`readlink -f`), so a link on PATH works.
- `gdctl/bridge.ts`: `findProject`, `runGodot`, the request/response transport. The
  version check goes where a response is read.
- `gdctl/cli.ts`, `gdctl/main.ts`: the command registry and `--help`; group help.
- `addons/agent_bridge/plugin.gd`, `dispatcher.gd`, `plugin.cfg`: the addon. `plugin.cfg`'s
  `version` is `"0.1"` today.
- `gdctl/tests/helpers.ts`: `withCopy` copies the addon with `cp` today.
- `README.md`, `skills/gdctl/SKILL.md`.
- Users: `/workspaces/games/space-platformer-2` (`addons/agent_bridge/`, `CLAUDE.md`),
  `/workspaces/games/handheld-games/games/mantle-godot` (`addons/agent_bridge/`,
  `README.md`).

## Contracts

### `install.sh`

`./install.sh [<bin dir>]`, default `~/.local/bin`. Makes `<bin dir>/gdctl` a symlink to
this repo's `gdctl/gdctl` (replacing an existing link, refusing to replace a regular file),
checks `deno` and `godot` are on PATH (a warning, not an error), and prints
`OK gdctl=<link> -> <target>`. Idempotent. Says so when `<bin dir>` isn't on PATH.

### The version stamp

- `addons/agent_bridge/version.gd`: `const BRIDGE_VERSION := <int>`, preloaded by
  `dispatcher.gd`.
- Every bridge response gains `"bridge_version": <int>` (success and error alike).
- `gdctl/bridge.ts` exports `BRIDGE_VERSION` (the same integer). When a response's
  `bridge_version` is missing or differs: `ERR addon-outdated project addon is v<n|none>,
  gdctl is v<m>; run: gdctl addon sync` (exit 1), before printing any result.
- `runtime_runner.gd` (run / shot) prints `gdctl-runner bridge_version=<int>` first, and
  the CLI checks it the same way.
- A test asserts the two integers are equal (reading `version.gd` as text is fine there).

### `gdctl addon ...`

None of these launch Godot. `<project>` is the usual walk up to `project.godot`.

| Command | Does | Output |
|---|---|---|
| `addon install` | copy the addon into `<project>/addons/agent_bridge/` (error `addon-exists` if it's there: use `sync`) and enable it in `project.godot` | `OK installed=res://addons/agent_bridge version=<n> enabled=<true\|already>` |
| `addon sync` | replace `<project>/addons/agent_bridge/` with this repo's copy: files added, changed and removed; `.uid` files kept as the project has them | `OK version=<old>-><new> changed=<n>` then `added <res path>` / `changed <res path>` / `removed <res path>` lines |
| `addon status` | compare without writing | `OK version=<project> gdctl=<n> current=<true\|false>`, then the same per-file lines for what `sync` would change; exit 1 when not current |

- **Enabling the plugin** is the one place gdctl writes `project.godot` as text: add
  `res://addons/agent_bridge/plugin.cfg` to `[editor_plugins] enabled=PackedStringArray(...)`,
  creating the section if absent, leaving every other byte alone. Godot's own
  `ProjectSettings.save()` would reorder and rewrite the file.
- `.uid` files: keep the project's when they exist (Godot regenerates any that are missing,
  and changing them would churn the project's git history).

### Group help

`gdctl <group> --help` and `gdctl <group>` print `usage: gdctl <group> <command> ...` and
that group's commands in the `--help` format, exit 0 for `--help`, 2 for a bare group.
Today both print `ERR usage unknown command: <group>` and the full list.

## Concept boundaries

- **`addon`** commands manage the bridge's files in a project; they are not `project`
  commands (those ask Godot about the project) and never launch Godot.
- **`BRIDGE_VERSION`** is the CLI-to-addon protocol version. `plugin.cfg`'s `version` is
  Godot's display string for the plugin list; set it to the same number, but code reads
  `version.gd`.
- **`install.sh`** puts the CLI on a machine; **`addon install`** puts the addon in a
  project.

## Validation

- `deno test -A gdctl/tests/` passes, with `withCopy` installing the addon through
  `gdctl addon install` (the fixture keeps no addon of its own).
- New tests: `addon install` on a copy without it enables it and a following
  `project info` works; `addon status` on a copy with a changed file reports it and exits 1;
  `addon sync` restores it, keeps `.uid` files, and reports the change; a copy with
  `bridge_version` edited to 0 fails any editor command with `addon-outdated`; group help
  prints only the group.
- `./install.sh <tmp dir>` twice prints the same `OK` line and leaves one symlink.
- In both user projects, `gdctl addon status` reports `current=true` after the switch, and
  `gdctl scene tree <a scene>` works from the project folder.

## .gitignore

Nothing new.

## Not in this plan

- Getting the repo into a project's devcontainer (a mount plus `install.sh`, like
  agentsprite's mount in space-platformer-2's `.devc/devc.jsonc`): each project's own
  devcontainer config, done there.
- Installing the skill into projects: see `gdctl-skill-install` (Not Ready).
