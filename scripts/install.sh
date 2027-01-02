#!/usr/bin/env sh
# OfferPilot one-line installer.
#
#   curl -sSL https://get.offerpilot.dev | sh
#   curl -sSL https://get.offerpilot.dev | sh -s -- --install-dir ~/.local/bin
#
# Installs the Python `op` CLI using uv. This requires Python 3.11+ and uv.
# The canonical op remains registered when using --name; choose an unused
# bin directory if op is already occupied. Do not concurrently change
# the launcher paths or the uv tool installation while installing/upgrading.

set -eu

REPO="offercontext/offerpilot"
INSTALL_DIR="${INSTALL_DIR:-${HOME}/.local/bin}"
INSTALL_NAME="${INSTALL_NAME:-op}"
SOURCE="${SOURCE:-https://github.com/${REPO}.git}"

err() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; }
info() { printf '\033[36m=>\033[0m %s\n' "$*"; }

require_tools() {
  if ! command -v uv >/dev/null 2>&1; then
    err "uv is required. Install it first: curl -LsSf https://astral.sh/uv/install.sh | sh"
    exit 1
  fi
}

install_source() {
  # uv may overwrite a registered executable, even without --force, when
  # its receipt still claims a launcher that has since been replaced.
  # Keep uv's canonical launcher in place; aliases are separate symlinks.
  if ! command -v python3 >/dev/null 2>&1; then
    err "Python 3.11+ is required to check uv's installation receipt"
    exit 1
  fi
  python3 - "$INSTALL_DIR" "$INSTALL_NAME" "$SOURCE" <<'PYTHON'
import os
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

try:
    import tomllib
except ImportError:
    sys.exit("Error: Python 3.11+ is required to check uv's installation receipt")


def fail(message):
    sys.exit(f"Error: {message}")


def exact_link(path, target):
    return path.is_symlink() and os.readlink(path) == str(target)


def check_launcher(path, target):
    if os.path.lexists(path) and not exact_link(path, target):
        fail(f"refusing to overwrite {path}; choose an unused launcher location")


bin_dir = Path(sys.argv[1]).expanduser().resolve()
name, source = sys.argv[2:]
if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", name):
    fail("invalid launcher name; use a simple executable name")
bin_dir.mkdir(parents=True, exist_ok=True)
os.environ["UV_TOOL_BIN_DIR"] = str(bin_dir)
tool_dir = Path(subprocess.check_output(["uv", "tool", "dir"], text=True).strip()).resolve()
package = tool_dir / "offerpilot"
receipt = package / "uv-receipt.toml"
canonical = bin_dir / "op"
expected = package / "bin" / "op"
alias = bin_dir / name

# A registered entrypoint can be removed during upgrades, including from
# an old bin directory. Only allow a recognized, in-place receipt and an
# absent or exact uv-owned launcher. No repair of ambiguous installations.
# This is a preflight, not an atomic check against external changes during
# uv execution: do not concurrently mutate this installation or bin paths.
if os.path.lexists(package):
    if package.is_symlink() or not package.is_dir() or receipt.is_symlink():
        fail("unrecognized OfferPilot installation; inspect it before upgrading")
    try:
        tool = tomllib.loads(receipt.read_text())["tool"]
        entries = tool["entrypoints"]
        if not isinstance(entries, list) or len(entries) != 1:
            raise ValueError("unexpected entrypoints")
        entry = entries[0]
        old = entry["name"]
        if old not in ("op", "oc") or entry["from"] != "offerpilot":
            raise ValueError("unexpected entrypoint")
        old_path = bin_dir / old
        if entry["install-path"] != str(old_path):
            fail("OfferPilot is registered in another bin directory; upgrade in place first")
        check_launcher(old_path, package / "bin" / old)
    except (OSError, KeyError, TypeError, ValueError):
        fail("unrecognized OfferPilot receipt; inspect it before upgrading")
    if old == "oc" and os.path.lexists(canonical):
        fail(f"refusing to overwrite {canonical}; choose an unused launcher location")
else:
    if os.path.lexists(canonical):
        fail(f"refusing to overwrite {canonical}; choose an unused launcher location")

check_launcher(canonical, expected)
if name != "op" and os.path.lexists(alias) and not exact_link(alias, "op"):
    # In particular, never move uv's registered launcher over a file or
    # into a directory, and never adopt an old moved launcher blindly.
    fail(f"refusing to overwrite {alias}; choose an unused alias")

# Bind the requirement to OfferPilot so a different package cannot be
# accidentally installed via --source. Normalize the default Git URL.
if re.match(r"^https?://", source) and source.endswith(".git"):
    source = "git+" + source
elif Path(source).exists():
    source = Path(source).resolve().as_uri()
subprocess.run(
    ["uv", "tool", "install", "--python", "3.12", "--upgrade", "--", f"offerpilot @ {source}"],
    check=True,
)
if not exact_link(canonical, expected) or not canonical.is_file():
    fail(f"uv did not install the expected launcher {canonical}")
subprocess.run([str(canonical), "--help"], stdout=subprocess.DEVNULL, check=True)
if name != "op":
    try:
        alias.symlink_to("op")
    except FileExistsError:
        if not exact_link(alias, "op"):
            fail(f"refusing to overwrite {alias}; choose an unused alias")

launcher = shlex.quote(str(alias))
print(f"Installed {alias}")
print(f"Next: {launcher} start")
print("AI is optional. Configure a provider in Settings > AI & Models when needed.")
if shutil.which(name) != str(alias):
    print(f"Warning: {name} does not resolve to the installed launcher on PATH; use {launcher}.",
          file=sys.stderr)
PYTHON
}

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --install-dir) INSTALL_DIR="$2"; shift 2 ;;
      --name) INSTALL_NAME="$2"; shift 2 ;;
      --source) SOURCE="$2"; shift 2 ;;
      -h|--help)
        sed -n '2,13p' "$0"
        exit 0 ;;
      *) err "unknown flag: $1"; exit 1 ;;
    esac
  done
  require_tools
  install_source
}

main "$@"
