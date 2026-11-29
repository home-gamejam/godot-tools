#!/bin/sh
# godot-tools installer: puts the tools' standalone binaries in a user bin dir.
#
#   curl -fsSL https://raw.githubusercontent.com/home-gamejam/godot-tools/main/install.sh | sh
#   curl -fsSL .../install.sh | sh -s -- [--version <v>] [--bin-dir <dir>] [<tool>...]
#   ./install.sh --from-source [--bin-dir <dir>] [<tool>...]    # link a checkout's tools
#
# Tools: every tool below by default; name some to install only those.
# Bin dir: --bin-dir, else $GODOT_TOOLS_BIN, else ~/.local/bin.
# GODOT_TOOLS_BASE_URL replaces the GitHub releases download URL (a mirror, or a local
# server in tests); under it are <tool>-v<version>/ and <tool>-latest/.
# Needs sh, curl, uname, gzip, and sha256sum or shasum. Godot itself is not installed.
set -eu

TOOLS="gdcli"
BASE_URL="${GODOT_TOOLS_BASE_URL:-https://github.com/home-gamejam/godot-tools/releases/download}"

err() {
  echo "ERR $1 $2" >&2
  exit 1
}

usage() {
  echo "usage: install.sh [--version <v>] [--bin-dir <dir>] [--from-source] [<tool>...]" >&2
  exit 2
}

version="latest"
bin_dir="${GODOT_TOOLS_BIN:-$HOME/.local/bin}"
from_source=0
selected=""
while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || usage; version="${2#v}"; shift 2 ;;
    --version=*) version="${1#--version=}"; version="${version#v}"; shift ;;
    --bin-dir) [ $# -ge 2 ] || usage; bin_dir="$2"; shift 2 ;;
    --bin-dir=*) bin_dir="${1#--bin-dir=}"; shift ;;
    --from-source) from_source=1; shift ;;
    -h | --help) usage ;;
    -*) echo "ERR usage unknown flag: $1" >&2; usage ;;
    *)
      case " $TOOLS " in
        *" $1 "*) selected="$selected $1" ;;
        *) err unknown-tool "$1 (known: $TOOLS)" ;;
      esac
      shift ;;
  esac
done
[ -n "$selected" ] || selected="$TOOLS"

# The published files of <tool> at <version> ("latest" is the rolling <tool>-latest).
release_dir() {
  if [ "$2" = latest ]; then echo "$BASE_URL/$1-latest"; else echo "$BASE_URL/$1-v$2"; fi
}

target() {
  os=$(uname -s) arch=$(uname -m)
  case "$os/$arch" in
    Linux/x86_64 | Linux/amd64) echo x86_64-unknown-linux-gnu ;;
    Linux/aarch64 | Linux/arm64) echo aarch64-unknown-linux-gnu ;;
    Darwin/x86_64) echo x86_64-apple-darwin ;;
    Darwin/arm64 | Darwin/aarch64) echo aarch64-apple-darwin ;;
    *) err unsupported-platform "$os/$arch" ;;
  esac
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else err missing-tool "sha256sum or shasum"
  fi
}

fetch() {
  curl -fsSL --retry 3 -o "$2" "$1" || err download-failed "$1"
}

mkdir -p "$bin_dir" || err bin-dir "cannot create $bin_dir"
bin_dir=$(cd "$bin_dir" && pwd)

tmp=""
cleanup() { [ -z "$tmp" ] || rm -rf "$tmp"; }
trap cleanup EXIT INT TERM

install_release() {
  tool="$1" t=$(target)
  file="$tool-$t.gz"
  dir=$(release_dir "$tool" "$version")
  [ -n "$tmp" ] || tmp=$(mktemp -d)
  fetch "$dir/SHA256SUMS" "$tmp/SHA256SUMS"
  fetch "$dir/$file" "$tmp/$file"
  want=$(awk -v f="$file" '$2 == f || $2 == "*" f { print $1 }' "$tmp/SHA256SUMS")
  [ -n "$want" ] || err checksum-missing "$file not in $dir/SHA256SUMS"
  [ "$(sha256 "$tmp/$file")" = "$want" ] || err checksum-mismatch "$file from $dir"
  gzip -dc "$tmp/$file" >"$tmp/$tool" || err bad-archive "$file"
  chmod +x "$tmp/$tool"
  # Same filesystem as the bin dir, so the final mv is atomic (a running tool isn't
  # broken mid-write).
  cp "$tmp/$tool" "$bin_dir/.$tool.new"
  mv -f "$bin_dir/.$tool.new" "$bin_dir/$tool"
}

install_source() {
  tool="$1"
  src_dir=$(cd "$(dirname "$0")" && pwd)
  src="$src_dir/$tool/$tool"
  [ -x "$src" ] || err not-a-checkout "$src not found (run --from-source from a godot-tools checkout)"
  command -v deno >/dev/null 2>&1 || err missing-tool "deno (--from-source runs $tool from its source)"
  dst="$bin_dir/$tool"
  if [ -e "$dst" ] && [ ! -L "$dst" ]; then
    err exists "$dst is a regular file; remove it to link the checkout"
  fi
  ln -sfn "$src" "$dst"
}

for tool in $selected; do
  if [ "$from_source" = 1 ]; then install_source "$tool"; else install_release "$tool"; fi
  v=$("$bin_dir/$tool" --version 2>/dev/null | awk '{ print $2 }') || v=""
  [ -n "$v" ] || err broken-install "$bin_dir/$tool --version failed"
  echo "OK $tool=$bin_dir/$tool version=$v"
done

case ":$PATH:" in
  *":$bin_dir:"*) ;;
  *) echo "warning: $bin_dir is not on PATH; add: export PATH=\"$bin_dir:\$PATH\"" >&2 ;;
esac
[ -n "${GODOT:-}" ] || command -v godot >/dev/null 2>&1 ||
  echo "warning: godot is not on PATH (the tools need Godot 4; set GODOT to its path otherwise)" >&2
