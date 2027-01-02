#!/usr/bin/env python3
"""Exercise the real POSIX installer and uv with disposable offline wheels."""
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
INSTALL = ROOT / "scripts/install.sh"


def wheel(root, version, entry="op", package="offerpilot"):
    dist = f"{package}-{version}"
    target = root / f"{dist}-py3-none-any.whl"
    with zipfile.ZipFile(target, "w") as archive:
        for name, body in {
            "fixture.py": f"def main(): print({version!r})\n",
            f"{dist}.dist-info/METADATA": f"Metadata-Version: 2.1\nName: {package}\nVersion: {version}\n",
            f"{dist}.dist-info/WHEEL": "Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
            f"{dist}.dist-info/entry_points.txt": f"[console_scripts]\n{entry} = fixture:main\n",
            f"{dist}.dist-info/RECORD": "",
        }.items():
            archive.writestr(name, body)
    return target


def run(command, env, success=True):
    result = subprocess.run(command, env=env, text=True, capture_output=True)
    assert (result.returncode == 0) == success, (command, result.stdout, result.stderr)
    return result


def main():
    with tempfile.TemporaryDirectory(prefix="offerpilot-install-safety-") as tmp:
        root = Path(tmp)
        one, two = wheel(root, "0.1"), wheel(root, "0.2")
        old = wheel(root, "0.0", "oc")
        other = wheel(root, "0.3", package="foreign")
        marker = b"foreign launcher - preserve me"

        def fixture(name):
            folder = root / name
            bin_dir = folder / "bin"
            bin_dir.mkdir(parents=True)
            env = {**os.environ, "UV_TOOL_DIR": str(folder / "tools"),
                   "UV_TOOL_BIN_DIR": str(bin_dir), "UV_CACHE_DIR": str(root / "cache"),
                   "UV_OFFLINE": "1"}
            return env, bin_dir

        def install(env, bin_dir, source=one, name="op", success=True):
            return run([str(INSTALL), "--source", str(source), "--install-dir", str(bin_dir),
                        "--name", name], env, success=success)

        def old_install(env):
            run(["uv", "tool", "install", "--python", "3.12", "--", str(old)], env)

        env, bin_dir = fixture("target")
        (bin_dir / "op").write_bytes(marker)
        install(env, bin_dir, success=False)
        assert (bin_dir / "op").read_bytes() == marker
        (bin_dir / "op").unlink()
        (bin_dir / "op").symlink_to(root / "missing")
        install(env, bin_dir, success=False)
        assert (bin_dir / "op").is_symlink()

        env, bin_dir = fixture("alias")
        (bin_dir / "alt").write_bytes(marker)
        install(env, bin_dir, name="alt", success=False)
        assert (bin_dir / "alt").read_bytes() == marker
        assert not (bin_dir / "op").exists()
        (bin_dir / "alt").unlink()
        (bin_dir / "alt").mkdir()
        install(env, bin_dir, name="alt", success=False)
        assert (bin_dir / "alt").is_dir()
        install(env, bin_dir, name="../escape", success=False)
        install(env, bin_dir, source=other, success=False)
        assert not (Path(env["UV_TOOL_DIR"]) / "foreign").exists()

        env, bin_dir = fixture("space 'quoted")
        earlier = root / "earlier"
        earlier.mkdir()
        (earlier / "op").write_bytes(marker)
        (earlier / "op").chmod(0o755)
        env["PATH"] = str(earlier) + os.pathsep + env["PATH"]
        result = install(env, bin_dir)
        assert "Warning:" in result.stderr
        next_line = next(line for line in result.stdout.splitlines() if line.startswith("Next: "))
        assert shlex.split(next_line[6:]) == [str(bin_dir / "op"), "start"]
        assert (earlier / "op").read_bytes() == marker
        result = install(env, bin_dir, name="alt")
        next_line = next(line for line in result.stdout.splitlines() if line.startswith("Next: "))
        assert shlex.split(next_line[6:]) == [str(bin_dir / "alt"), "start"]
        assert os.readlink(bin_dir / "alt") == "op"
        install(env, bin_dir, source=two, name="alt")
        assert run([str(bin_dir / "alt")], env).stdout.strip() == "0.2"

        # uv will replace an executable with a stale registered receipt,
        # and may unlink a foreign old launcher when relocating its bin dir.
        (bin_dir / "op").unlink()
        (bin_dir / "op").write_bytes(marker)
        install(env, bin_dir, source=one, success=False)
        assert (bin_dir / "op").read_bytes() == marker
        relocated = root / "relocated"
        install(env, relocated, source=one, success=False)
        assert (bin_dir / "op").read_bytes() == marker
        assert not (relocated / "op").exists()

        env, bin_dir = fixture("legacy")
        old_install(env)
        install(env, bin_dir)
        assert (bin_dir / "op").is_symlink() and not os.path.lexists(bin_dir / "oc")
        env, bin_dir = fixture("legacy-foreign")
        old_install(env)
        (bin_dir / "oc").unlink()
        (bin_dir / "oc").write_bytes(marker)
        install(env, bin_dir, success=False)
        assert (bin_dir / "oc").read_bytes() == marker
    print("POSIX installer ownership/alias safety gate passed (offline synthetic tools)")


if __name__ == "__main__":
    main()
