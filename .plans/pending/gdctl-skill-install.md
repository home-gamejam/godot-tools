# gdctl-skill-install: the gdctl skill and the repo mounted in every Godot project's devcontainer

## Checklist

- [ ] The skill is ready to mount: `skills/gdctl/SKILL.md` matches `gdctl --help` and the plans built so far, and finds gdctl on PATH or at `/workspaces/tools/godot-tools/gdctl/gdctl`
- [ ] README "Using it in a project": the devc step (below) before the addon step
- [ ] **User:** in space-platformer-2 and handheld-games, `devc config` picks `godot-tools` (source) and `godot-tools/skills/gdctl` (skill), then rebuilds
- [ ] Each project's docs keep only what's specific to it and point at the skill: space-platformer-2's `CLAUDE.md` "gdctl" section, handheld-games' `games/mantle-godot/README.md` gdctl paragraph
- [ ] Check from a session in each rebuilt container: the `gdctl` skill is listed, and `ls /workspaces/tools/godot-tools/gdctl/gdctl` works

## Goal

`skills/gdctl/SKILL.md` exists, but no project loads it, and a project's own devcontainer
doesn't mount godot-tools at all (space-platformer-2's mounts agentsprite and devc-tools,
not this repo). So an agent in that container can't run gdctl and learns it from each
project's docs, which repeat the command list and drift.

## Settled decisions (2026-11-27, with the user)

- **devc's managed `devc:skills` mounts carry the skill**: each project mounts
  `skills/gdctl` from this repo, live (edits here show up at once, no copies). Not a Claude
  Code plugin, and `gdctl addon install` doesn't copy it.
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
  `devc-core/mounts.ts`), so the folder must be named `gdctl`.
- Agents don't edit those blocks or run the picker: they're the user's, and mounts take
  effect only on a rebuild. handheld-games' overlay is host-only (not in the repo).

## Existing touchpoints

- `skills/gdctl/SKILL.md`, `README.md` ("Using it in a project").
- `/workspaces/games/space-platformer-2/CLAUDE.md` ("gdctl") and `.devc/devc.jsonc` (its
  overlay; `devc:skills` block empty today).
- `/workspaces/games/handheld-games/games/mantle-godot/README.md` (the gdctl paragraph).

## Contracts

- **Skill folder:** `skills/gdctl/` holds `SKILL.md` only (plus files it links to, if it
  grows). Its `name:` is `gdctl`, the folder name.
- **The path the skill names** for the CLI: `gdctl` on PATH, else
  `/workspaces/tools/godot-tools/gdctl/gdctl` (the `devc:source` mount point, from the
  containers' `/workspaces/tools/<repo>` layout).
- **README, by hand outside devc:**
  `ln -s /path/to/godot-tools/skills/gdctl ~/.claude/skills/gdctl`.

## Concept boundaries

- **The skill** (how an agent uses gdctl, any project) vs **a project's docs** (its scenes,
  layers, suites, which commands don't work there) vs **this repo's `CLAUDE.md`** (how to
  work on gdctl itself).

## Validation

- A fresh session in each rebuilt container lists the `gdctl` skill, and
  `/workspaces/tools/godot-tools/gdctl/gdctl --help` runs there.

## .gitignore

Nothing new.
