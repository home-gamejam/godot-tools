# gdcli-release: a compiled gdcli, published, and a one-line installer

## Checklist

- [x] Going public: `LICENSE` (MIT), docs read well to a stranger (see "Going public")
- [x] **User:** create the empty public repo `home-gamejam/godot-tools` on GitHub; then add it as `origin` and push `main`
- [x] `gdcli/version.ts` and `gdcli --version`
- [x] `deno task build`: `dist/gdcli/<target>/gdcli` for the four targets, addon included; `dist/gdcli/SHA256SUMS`
- [x] The compiled binary runs `addon install` from its bundled files (checked on linux-x86_64 here)
- [x] `install.sh` at the repo root: the `curl | bash` installer, plus `--from-source` for a checkout
- [x] `.github/workflows/release-gdcli.yml`: a `gdcli-v*` tag builds and publishes a GitHub release
- [x] First release published (`gdcli-v0.1.0`, 2026-11-29, workflow green); the one-liner, `--version 0.1.0` and the release's own `install.sh` each install the same binary into an empty dir (~5 s here)
- [x] `gdcli-v0.1.1` released (2026-11-29: skill and build changes only; `gdcli-latest` moved to it, the one-liner installs 0.1.1). It carries a `gdcli-skill.zip`; later releases don't (see "Changes made")
- [x] **User:** upload the skill in the Claude app (2026-11-29, `SKILL.md` on its own)
- [ ] **User:** in a cloud session with the default network access, the skill installs gdcli (release downloads unconfirmed by the docs; see "Cloud sessions")
- [x] Docs: root README "Install", `gdcli/README.md` "Using it in a project", the skill's "Find it", `CLAUDE.md` (how to cut a release)

## Changes made while implementing (2026-11-29)

- **Published binaries are gzipped** (`gdcli-<target>.gz`, ~35 MB from ~105 MB), since
  download time is most of an install in a cloud session. `SHA256SUMS` in a release covers
  the `.gz` files; the installer verifies, then `gzip -dc`s (gzip joins the needed tools).
- **`deno task build` also writes `dist/gdcli/release/`**: the exact published files
  (`.gz`s, their `SHA256SUMS`, `install.sh`), so the workflow and local installer tests
  use the same dir. `dist/gdcli/<target>/gdcli` and its `SHA256SUMS` are as planned.
  `--current` builds only this machine's target (no release dir).
- **The one-liner pipes to `sh`**, not `bash` (the script is POSIX; checked under dash).
- **The skill installs gdcli when it's missing** (in a cloud session without asking;
  `/usr/local/bin` as root, else `~/.local/bin`). Skills
  enabled on the claude.ai account load in cloud sessions (code.claude.com/docs skills
  page, read 2026-11-29), so the uploaded skill replaces a per-environment setup script.
- **Skills aren't released with the CLI** (decided 2026-11-29, with the user): a skill
  edit shouldn't need a version bump. 0.1.1 shipped a `gdcli-skill.zip`; that was dropped
  after it. Its `SKILL.md` is uploaded on its own (the app takes a single file; root README "Install").
  Deferred: the CLI bundling its skill, with a command that installs it.
- The workflow also runs the compiled binary's `addon install` into a fixture copy, which
  needs no Godot.

## Cloud sessions

From code.claude.com's cloud-environments page (read 2026-11-29): the default network
access ("Limited" with package managers) allows `github.com`, `raw.githubusercontent.com`,
`objects.githubusercontent.com` and `release-assets.githubusercontent.com`. GitHub traffic
goes through a proxy that 403s API calls and source archives for repos not attached to the
session; raw files of public repos are documented as reachable, release downloads aren't
mentioned either way. So the installer uses only plain `curl` of `releases/download/...`
(no `api.github.com`, no `gh`), and the rolling `gdcli-latest` tag means no API lookup of
the newest version. Recommended: the environment's setup script (root, cached ~7 days)
with `--bin-dir /usr/local/bin`.

## Goal

gdcli runs today as a shell script that starts `deno` on its source, so a machine needs
the repo and Deno. After this plan, one command installs a standalone `gdcli` binary that
carries its own addon:

```sh
curl -fsSL https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh | bash
```

and a devcontainer can mount `dist/gdcli/<target>/` the way it mounts agentsprite's
`dist/bin/<target>/`.

## Settled decisions

- **Deno, compiled.** `deno compile` (about 90 MB, the runtime included; size doesn't
  matter next to Godot's own launch time). Same toolchain and layout as agentsprite.
- **The addon is bundled in the binary** (`--include gdcli/addon`), so `gdcli addon install`
  always writes the addon that matches that binary.
- **Godot is not bundled or installed.** The installer warns when `godot` isn't on PATH.
- **The host is behind one function.** The build, the file names, the checksums and the
  installer are the same for any host; only `release_dir` (below) changes.
- **Per-tool releases.** Tags are `<tool>-v<semver>` (`gdcli-v0.1.0`), so later tools in
  godot-tools release on their own.
- **No sudo.** Installs into a user bin dir.

## Hosting (settled 2026-11-27, with the user)

**A public GitHub repo, `home-gamejam/godot-tools`, MIT licensed; binaries on its GitHub
Releases.** Anonymous downloads, free. (Cloudflare Pages / Workers cap files at 25 MiB, too
small; R2 was the fallback for a private repo.)

- **Versioned release:** tag and release `<tool>-v<version>`; files at
  `https://github.com/home-gamejam/godot-tools/releases/download/<tool>-v<version>/<file>`.
- **Latest:** a rolling release `<tool>-latest`, marked pre-release (so the repo's
  "Latest" badge stays on a versioned release), its assets replaced on each publish
  (`gh release upload --clobber`) and its tag moved to the new commit. GitHub's own
  `releases/latest` can't be used: with per-tool tags it means "the newest release of any
  tool".
- So `release_dir <tool> <version>` is
  `https://github.com/home-gamejam/godot-tools/releases/download/<tool>-v<version>`, and
  for `latest`, `.../download/<tool>-latest`.
- **The installer itself** is served from `main`:
  `https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh`. It's also
  attached to each release, so a pinned version's installer stays fetchable.

## Going public

- `LICENSE`: MIT, copyright the repo's author (the git author name), 2026.
- The history moved from space-platformer-2 is published as is; its commits carry the
  author's GitHub commit email (already public on their other repos).
- Docs: the root README opens with what the tools are and the install one-liner, for
  someone who has never seen this setup. Devcontainer paths (`/workspaces/...`) and the
  author's own games stay where they explain something (the users section, the skill's
  fallback path), described as this author's setup, not requirements.
- No secrets: the release workflow uses only the built-in `GITHUB_TOKEN`
  (`permissions: contents: write`).

## Existing touchpoints

- `gdcli/main.ts`, `gdcli/cli.ts`: `--version` beside `--help`.
- `gdcli/deno.json`: gains a `build` task.
- `gdcli/addon/agent_bridge/`: bundled. How the CLI finds it is `gdcli-addon`'s
  "Where the CLI finds the addon".
- `gdcli/gdcli`: the shim stays for running from source.
- agentsprite's repo (`/workspaces/tools/agentsprite`: `dist/bin/<target>/`, its build
  scripts) is prior art for the `deno compile` layout and targets.

## Contracts

### Version

`gdcli/version.ts` exports `GDCLI_VERSION` (semver string). `gdcli --version` prints
`gdcli <GDCLI_VERSION> bridge=<BRIDGE_VERSION>` and exits 0, without a project.
The release workflow refuses a tag that doesn't equal `gdcli-v<GDCLI_VERSION>`.

### Build

`deno task build` (in `gdcli/`) writes, for each target:

| Target (Deno's name) | Installer's `uname -s`/`uname -m` |
|---|---|
| `x86_64-unknown-linux-gnu` | `Linux` / `x86_64` |
| `aarch64-unknown-linux-gnu` | `Linux` / `aarch64`, `arm64` |
| `x86_64-apple-darwin` | `Darwin` / `x86_64` |
| `aarch64-apple-darwin` | `Darwin` / `arm64` |

- `dist/gdcli/<target>/gdcli` (from the repo root), executable, built with
  `deno compile -A --include gdcli/addon --target <target>`.
- `dist/gdcli/SHA256SUMS`: `sha256sum` format, one line per binary, named
  `<target>/gdcli`.
- Cross-compiles from Linux; no Mac needed.

### Published files (one release per version, plus the rolling latest)

```
gdcli-<target>     the binary, one per target
SHA256SUMS         lines for the four gdcli-<target> files
install.sh         this release's installer
```

### `install.sh`

```sh
curl -fsSL https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh | bash
curl -fsSL https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh | bash -s -- [--version <v>] [--bin-dir <dir>] [<tool>...]
./install.sh --from-source [--bin-dir <dir>] [<tool>...]     # from a checkout: symlink, no download
```

- Plain POSIX `sh` plus `curl`, `uname`, and `sha256sum` or `shasum -a 256`. `set -eu`.
- **Tools:** default every tool the script knows (today `gdcli`); names select some.
- **Download:** detect the target (table above; anything else is
  `ERR unsupported-platform <os>/<arch>`), fetch `<tool>-<target>` and `SHA256SUMS` from
  `release_dir <tool> <version or latest>` into a temp dir, verify the checksum
  (`ERR checksum-mismatch`), `chmod +x`, then `mv` into `<bin dir>/<tool>` (atomic; a
  running gdcli isn't broken mid-write).
- **`--from-source`:** link `<bin dir>/<tool>` to `<checkout>/<tool>/<tool>` (the
  checkout the script sits in), replacing a link but refusing to replace a regular file.
  Needs `deno`.
- **Bin dir:** `--bin-dir`, else `$GODOT_TOOLS_BIN`, else `~/.local/bin` (created).
- **Base URL override:** `GODOT_TOOLS_BASE_URL` replaces
  `https://github.com/home-gamejam/godot-tools/releases/download`, for testing against a
  local server or a mirror (the layout under it stays `<tool>-v<version>/` and
  `<tool>-latest/`).
- **Output:** per tool `OK <tool>=<path> version=<v>` (from running `<tool> --version`),
  then warnings: `<bin dir>` not on PATH (with the line to add), `godot` not on PATH.
  Errors go to stderr as `ERR <code> <message>`, exit 1.
- Idempotent: running it again installs the same version over itself.

### Release workflow

`.github/workflows/release-gdcli.yml`, on a pushed tag `gdcli-v*`: check the tag against
`GDCLI_VERSION`, `deno task build`, run the compiled linux-x86_64 binary's
`--version`, create the `gdcli-v<version>` release with the files above (`gh`, which the
runners have), then update `gdcli-latest`. Actions pinned by commit, as in
handheld-games' deploy workflow. Public repos have unlimited Actions minutes.

## Concept boundaries

- **`install.sh`** puts tools on a machine; **`gdcli addon install`** puts the addon in a
  project.
- **`GDCLI_VERSION`** (semver, the CLI's release) vs **`BRIDGE_VERSION`** (integer, the
  CLI-to-addon protocol, `gdcli-addon`). A release may change one without the other.
- **`dist/`** (build output, never committed) vs **the release dir** (published files).

## Validation

- `deno task build` produces four binaries and a `SHA256SUMS` that `sha256sum -c` accepts
  (from `dist/gdcli/`).
- The compiled linux-x86_64 binary, outside the repo: `--version`; `addon install` into a
  copy of `fixtures/platformer/` without an addon; then `project info` there works.
- `install.sh` against a local server (`GODOT_TOOLS_BASE_URL`, serving a release dir
  built from `dist/`): installs into a temp bin dir, prints the `OK` line, is idempotent;
  a corrupted binary fails with `checksum-mismatch`; `--from-source` makes a working link.
- After the first real release (`gdcli-v0.1.0`): the one-liner installs it in a clean
  container, and `--version 0.1.0` installs the same file.

## .gitignore

`dist/` at the repo root.

## Not in this plan

- The CLI bundling its skill and a command that installs it (deferred, 2026-11-29).
- Mac code signing and notarisation (binaries fetched with `curl` aren't quarantined, so
  they run unsigned).
- Homebrew or other package managers.
- Releases of tools other than gdcli: the tag pattern, `release_dir` and `install.sh` are
  shaped so a later tool adds a workflow and a name, not a new installer.
