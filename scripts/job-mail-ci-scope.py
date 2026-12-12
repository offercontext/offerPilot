"""Select the Windows mail lock test from the complete Git event range.

The browser journeys have a separate manual-only job in the workflow.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
from typing import Any


def needs_native_lock(paths: list[str]) -> bool:
    if not paths:
        return True
    for path in paths:
        if path == "scripts/job-mail-ci-scope.py":
            return True
        if path.startswith(("web/", "scripts/job-mail-", "tests/fixtures/job_mail")):
            continue
        if path.startswith(("src/", "tests/", ".github/")):
            return True
        if path.startswith(("docs/", "plugins/dsh-offerpilot/", "scripts/dsh-")):
            continue
        if path.endswith(".md") or path in {"LICENSE", ".gitignore", ".gitattributes"}:
            continue
        # Dependencies and unknown inputs may affect native locking.
        return True
    return False


def _git(repo: Path, *args: str) -> bytes:
    return subprocess.check_output(["git", "-C", str(repo), *args], stderr=subprocess.PIPE)


def route(repo: Path, event_name: str, event: dict[str, Any], head: str) -> dict[str, Any]:
    full = {"native_lock": True, "paths": [], "reason": "unknown range", "base": None, "head": head}
    if event_name == "workflow_dispatch":
        return {**full, "reason": "manual dispatch"}
    try:
        if event_name == "pull_request":
            base = event["pull_request"]["base"]["sha"]
        elif event_name == "push":
            base = event["before"]
            if event.get("after") != head:
                return full
        else:
            return full
        if any(not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{40}", sha)
               or sha == "0" * 40 for sha in (base, head)):
            return full
        if _git(repo, "rev-parse", "HEAD").decode().strip() != head:
            return full
        # --no-renames retains both old and new paths. NUL separation handles
        # spaces, Unicode and line breaks without Git's quoted-path encoding.
        paths = [path.decode("utf-8", errors="strict") for path in
                 _git(repo, "diff", "--no-renames", "--name-only", "-z", base, head, "--")
                 .split(b"\0") if path]
    except (KeyError, TypeError, UnicodeError, OSError, subprocess.CalledProcessError):
        return full
    return {"native_lock": needs_native_lock(paths), "paths": paths,
            "base": base, "head": head, "reason": "complete event diff"}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--event-name", default=os.environ.get("GITHUB_EVENT_NAME", ""))
    parser.add_argument("--event-path", type=Path,
                        default=Path(os.environ.get("GITHUB_EVENT_PATH", "missing-event.json")))
    parser.add_argument("--head", default=os.environ.get("GITHUB_SHA", ""))
    parser.add_argument("--output", type=Path,
                        default=Path(os.environ.get("GITHUB_OUTPUT", "mail-scope-output.txt")))
    parser.add_argument("--summary", type=Path,
                        default=Path(os.environ.get("GITHUB_STEP_SUMMARY", "mail-scope-summary.md")))
    args = parser.parse_args()
    try:
        event = json.loads(args.event_path.read_text(encoding="utf-8"))
        if not isinstance(event, dict):
            event = {}
    except (OSError, ValueError):
        event = {}
    result = route(args.repo, args.event_name, event, args.head)
    with args.output.open("a", encoding="utf-8") as stream:
        stream.write(f"native_lock={str(result['native_lock']).lower()}\n")
    with args.summary.open("a", encoding="utf-8") as stream:
        stream.write("### Mail native lock coverage\n\n")
        stream.write(f"Compared {len(result['paths'])} changed paths ({result['reason']}).\n\n")
        stream.write("Native lock test " + ("required" if result["native_lock"] else "not required") + ".\n")
        stream.write("Browser checks run only on manual dispatch.\n")
    # Log only routing facts; do not render arbitrary filenames into workflow commands.
    print(json.dumps({key: value for key, value in result.items() if key != "paths"}))


if __name__ == "__main__":
    main()
