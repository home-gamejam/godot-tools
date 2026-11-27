# gdcli-release: a compiled gdcli, published, and a one-line installer

## Checklist

- [ ] **Settle at the start, with the user:** the repo's visibility and so the host (see "Hosting"); fill in `release_dir` for it
- [ ] `gdcli/version.ts` and `gdcli --version`
- [ ] `deno task build`: `dist/gdcli/<target>/gdcli` for the four targets, addon included; `dist/gdcli/SHA256SUMS`
- [ ] The compiled binary runs `addon install` from its bundled files (checked on linux-x86_64 here)
- [ ] `install.sh` at the repo root: the `curl | bash` installer, plus `--from-source` for a checkout
- [ ] `.github/workflows/release-gdcli.yml`: a `gdcli-v*` tag builds and publishes to the chosen host
- [ ] First release published; the installer run from its URL in a clean container installs it
- [ ] Docs: root README "Install", `gdcli/README.md` "Using it in a project", the skill's "Find it", `CLAUDE.md` (how to cut a release)

## Goal

gdcli runs today as a shell script that starts `deno` on its source, so a machine needs
the repo and Deno. After this plan, one command installs a standalone `gdcli` binary that
carries its own addon:

```sh
curl -fsSL <release dir>/install.sh | bash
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

## Hosting (choose at the start)

Cloudflare Pages and Workers static assets cap files at 25 MiB, so they can't hold the
binaries. The two that fit, both free:

| Repo | Host | `release_dir <tool> <version>` | Notes |
|---|---|---|---|
| Public | **GitHub Releases** | `https://github.com/<owner>/godot-tools/releases/download/<tool>-v<version>` | Anonymous downloads. `latest`: a rolling `<tool>-latest` release, its assets replaced on each publish (`gh release upload --clobber`). |
| Private | **Cloudflare R2**, a public bucket on a custom domain (a subdomain of a zone already on Cloudflare) | `https://<domain>/<tool>/v<version>` and `https://<domain>/<tool>/latest` | Free tier: 10 GB stored, no egress fees. Keep the last few versions per tool. The `r2.dev` URL is rate-limited: use the custom domain. Uploaded with `wrangler r2 object put` from CI (a Cloudflare API token as a repository secret). |

A private repo's GitHub release isn't reachable by plain `curl` (it needs a token); if the
repo is private, R2 is the host. Either way, `install.sh` is published inside each release
dir, so the one-liner is `curl -fsSL <release dir for latest>/install.sh | bash`.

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

### Published files (one release dir per version)

```
gdcli-<target>     the binary, one per target
SHA256SUMS         lines for the four gdcli-<target> files
install.sh         this release's installer
```

### `install.sh`

```sh
curl -fsSL <release dir>/install.sh | bash
curl -fsSL <release dir>/install.sh | bash -s -- [--version <v>] [--bin-dir <dir>] [<tool>...]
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
- **Base URL override:** `GODOT_TOOLS_BASE_URL` replaces the host part of `release_dir`,
  for testing against a local server or a mirror.
- **Output:** per tool `OK <tool>=<path> version=<v>` (from running `<tool> --version`),
  then warnings: `<bin dir>` not on PATH (with the line to add), `godot` not on PATH.
  Errors go to stderr as `ERR <code> <message>`, exit 1.
- Idempotent: running it again installs the same version over itself.

### Release workflow

`.github/workflows/release-gdcli.yml`, on a pushed tag `gdcli-v*`: check the tag against
`GDCLI_VERSION`, `deno task build`, run the compiled linux-x86_64 binary's
`--version`, publish the files above to the chosen host (and, on GitHub, move
`gdcli-latest`; on R2, copy into `gdcli/latest/`). Actions pinned by commit, as in
handheld-games' deploy workflow. Free-plan minutes are ample (one short job per release).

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
- After the first real release: the one-liner from the release URL installs gdcli in a
  clean container.

## .gitignore

`dist/` at the repo root.

## Not in this plan

- Mac code signing and notarisation (binaries fetched with `curl` aren't quarantined, so
  they run unsigned).
- Homebrew or other package managers.
- Releases of tools other than gdcli: the tag pattern, `release_dir` and `install.sh` are
  shaped so a later tool adds a workflow and a name, not a new installer.
