# gdcli-skill-install: the gdcli skill and the repo mounted in every Godot project's devcontainer

## Checklist

- [x] The skill is ready to mount: `skills/gdcli/SKILL.md` matches `gdcli --help` and the plans built so far, and finds gdcli on PATH or at `/workspaces/tools/godot-tools/gdcli/gdcli`
- [x] README "Using it in a project": the devc step (below) before the addon step
- [x] **User:** in the cockpit container (where the user works on every repo; see As built), `devc config` picks `godot-tools` (source) and `godot-tools/skills/gdcli` (skill), then rebuilds
- [x] Each project's docs keep only what's specific to it and point at the skill: space-platformer-2's `CLAUDE.md` "gdcli" section, handheld-games' `games/mantle-godot/README.md` gdcli paragraph
- [x] Check from a session in the rebuilt container: the `gdcli` skill is listed, and `ls /workspaces/tools/godot-tools/gdcli/gdcli` works

## Goal

`skills/gdcli/SKILL.md` exists, but no project loads it, and a project's own devcontainer
doesn't mount godot-tools at all (space-platformer-2's mounts agentsprite and devc-tools,
not this repo). So an agent in that container can't run gdcli and learns it from each
project's docs, which repeat the command list and drift.

## Settled decisions (2026-11-27, with the user)

- **devc's managed `devc:skills` mounts carry the skill**: each project mounts
  `skills/gdcli` from this repo, live (edits here show up at once, no copies). Not a Claude
  Code plugin, and `gdcli addon install` doesn't copy it.
- **The same `devc config` pass mounts the repo** (`devc:source`), so the CLI is there at
  `/workspaces/tools/godot-tools`.
- It's devcontainer-only. Outside a devcontainer, the README says how to install it by hand
  (a symlink into `~/.claude/skills/`).

## How devc does it (devc-tools, `devc/README.md` "devc config")

- `devc config [PATH]` is a picker the **user** runs on the host: source folders and skills
  folders are ticked in a TUI, then it writes the managed `devc:source` / `devc:skills`
  blocks of the project's overlay (`.devc/devc.jsonc`, or with `--repo` the host-only
  `~/.config/devc/repos/<key>/devc.jsonc`) and offers a rebuild.
- Skills mount at `/home/vscode/.claude/skills/<folder name>` (`SKILLS_CONTAINER_ROOT` in
  `devc-core/mounts.ts`), so the folder must be named `gdcli`.
- Agents don't edit those blocks or run the picker: they're the user's, and mounts take
  effect only on a rebuild. handheld-games' overlay is host-only (not in the repo).

## Existing touchpoints

- `skills/gdcli/SKILL.md`, `README.md` ("Using it in a project").
- `/workspaces/games/space-platformer-2/CLAUDE.md` ("gdcli") and `.devc/devc.jsonc` (its
  overlay; `devc:skills` block empty today).
- `/workspaces/games/handheld-games/games/mantle-godot/README.md` (the gdcli paragraph).

## Contracts

- **Skill folder:** `skills/gdcli/` holds `SKILL.md` only (plus files it links to, if it
  grows). Its `name:` is `gdcli`, the folder name.
- **The path the skill names** for the CLI: `gdcli` on PATH, else
  `/workspaces/tools/godot-tools/gdcli/gdcli` (the `devc:source` mount point, from the
  containers' `/workspaces/tools/<repo>` layout).
- **README, by hand outside devc:**
  `ln -s /path/to/godot-tools/skills/gdcli ~/.claude/skills/gdcli`.

## Concept boundaries

- **The skill** (how an agent uses gdcli, any project) vs **a project's docs** (its scenes,
  layers, suites, which commands don't work there) vs **this repo's `CLAUDE.md`** (how to
  work on gdcli itself).

## Validation

- A fresh session in each rebuilt container lists the `gdcli` skill, and
  `/workspaces/tools/godot-tools/gdcli/gdcli --help` runs there.

## .gitignore

Nothing new.

## As built (2026-11-28)

- The user works on every repo from one devcontainer, cockpit (`/workspaces/cockpit`),
  not each game's own, so that is the container set up: `devc config` there mounts
  `godot-tools` (source) and `godot-tools/skills/gdcli` (skill), and its overlay's
  `remoteEnv` puts `/workspaces/tools/godot-tools/gdcli` on PATH. Checked after the
  rebuild: the `gdcli` skill is listed, `which gdcli` finds the shim, and
  `gdcli addon status` in space-platformer-2 is `current=true`.
- space-platformer-2's and handheld-games' own overlays are left without the mounts. If a
  game is ever worked on in its own container, run the same `devc config` picks there.
