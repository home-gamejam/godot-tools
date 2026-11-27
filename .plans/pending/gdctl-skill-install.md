# gdctl-skill-install: the gdctl skill available in every Godot project

## Checklist

- [ ] Settle the open question below with the user
- [ ] The skill loads in space-platformer-2 and handheld-games sessions
- [ ] Each project's docs keep only what's specific to it (its scenes, layers, quirks) and point at the skill

## Goal

`skills/gdctl/SKILL.md` exists in this repo but no project loads it: agents learn gdctl
from each project's CLAUDE.md or README, which repeat the command list and drift.

## Open question (blocks this plan)

**How do skills reach a project?** Options:

1. The devc `devc:skills` mounts (space-platformer-2's `.devc/devc.jsonc` has a managed
   `devc:skills` block, empty today), mounting `skills/gdctl` into the project's
   `.claude/skills/`.
2. A Claude Code plugin in `/workspaces/tools/claude-plugins` that ships the skill.
3. `gdctl addon install` also writes `.claude/skills/gdctl/` into the project (a copy,
   like the addon).

## Existing touchpoints

- `skills/gdctl/SKILL.md`.
- space-platformer-2's `CLAUDE.md` ("gdctl" section) and handheld-games'
  `games/mantle-godot/README.md` ("gdctl" paragraph).

## Validation

- A fresh session in each project lists the `gdctl` skill.
