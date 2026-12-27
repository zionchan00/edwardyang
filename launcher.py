"""Optionally fast-forward the Edward Yang Archive, then open the local reader."""
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import webbrowser


ROOT = Path(__file__).resolve().parent
LEDGER = "archive_data/human_edits.jsonl"
ORIGIN = re.compile(
    r"(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)"
    r"zionchan00/edwardyang(?:\.git)?/?", re.IGNORECASE
)


def git(root, *args, timeout=10):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="Never",
               GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=5")
    result = subprocess.run(["git", *args], cwd=root, env=env, check=True,
                            capture_output=True, text=True, errors="replace", timeout=timeout)
    # Preserve the leading space that marks an unstaged edit in git status.
    return result.stdout.rstrip("\n")


def safe_to_update(root):
    # Ignore generated files and a user's separate Yang Launcher download.
    # Only an unstaged change to the append-only review log is allowed.
    status = git(root, "status", "--porcelain=v1", "--untracked-files=no")
    return status in ("", " M " + LEDGER)


def check(root, confirm=input):
    if not (root / ".git").exists() or not shutil.which("git"):
        print("No Git checkout or Git installation found. Opening the local copy.")
        return
    try:
        origin = git(root, "remote", "get-url", "origin")
        if not ORIGIN.fullmatch(origin):
            print("This checkout uses another remote. Skipping updates.")
            return
        if git(root, "branch", "--show-current") != "main":
            print("Only main can be updated. Keeping this branch.")
            return
        head = git(root, "rev-parse", "HEAD")
        print("Checking GitHub for Edward Yang Archive updates...", flush=True)
        remote = git(root, "ls-remote", "--exit-code", "origin", "refs/heads/main")
        match = re.fullmatch(r"([0-9a-f]{40})\trefs/heads/main", remote)
        if not match:
            print("Unexpected response from GitHub. Skipping updates.")
            return
        tip = match.group(1)
        if head == tip:
            print("Already up to date.")
            return
        if not safe_to_update(root):
            print("Local changes found. Leaving your files in place.")
            return
        prompt = f"GitHub main differs ({head[:7]} to {tip[:7]}). Download and install if safe? [y/N] "
        if confirm(prompt).strip().lower() not in ("y", "yes"):
            print("Keeping your current version.")
            return
        git(root, "fetch", "--no-tags", "--no-recurse-submodules", "origin",
            "refs/heads/main", timeout=120)
        if (git(root, "rev-parse", "FETCH_HEAD") != tip
                or git(root, "rev-parse", "HEAD") != head
                or git(root, "branch", "--show-current") != "main"
                or not safe_to_update(root)):
            print("The checkout or remote changed during the check. Try again next time.")
            return
        if git(root, "merge-base", head, tip) != head:
            print("The local branch has its own commits. Skipping updates.")
            return
        if git(root, "diff", "--name-only", head, tip, "--", LEDGER):
            print("The incoming version changes the review log. Reconcile it before updating.")
            return
        git(root, "merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore",
            "--no-edit", tip, timeout=None)
        print(f"Updated to {tip[:7]}.")
    except (OSError, subprocess.SubprocessError, EOFError):
        print("Could not complete the update check. Using your local copy.")


def main():
    if (ROOT / "index.html").is_file() and (ROOT / "edition").is_dir():
        print("Opening the portable edition offline.")
        if not webbrowser.open((ROOT / "index.html").as_uri()):
            print("Open index.html in the Yang Archive folder.")
        return 0
    if sys.version_info < (3, 10):
        print("Python 3.10 or newer is required.")
        return 1
    if not (ROOT / "archive_data/all_digital_edition.json").is_file() or not (ROOT / "start_offline.py").is_file():
        print("Keep the launcher beside start_offline.py in the full edwardyang checkout.")
        return 1
    port = int(os.environ.get("PORT", "8420"))
    with socket.socket() as probe:
        probe.settimeout(1)
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            print(f"Port {port} is in use. If the archive is running, close it before updating.")
            return 1
    check(ROOT)
    return subprocess.call([sys.executable, "start_offline.py"], cwd=ROOT)


if __name__ == "__main__":
    raise SystemExit(main())
