"""Exercise the updater against disposable local Git repositories only."""
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import launcher


def commit(root, name, value):
    (root / name).write_text(value, encoding="utf-8")
    launcher.git(root, "add", name)
    launcher.git(root, "-c", "user.name=Test", "-c", "user.email=test@example.org",
                 "commit", "--no-gpg-sign", "-qm", name)


@unittest.skipUnless(shutil.which("git"), "Git is required for the update tests")
class UpdateTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)
        self.upstream, self.root = base / "origin", base / "local copy"
        launcher.git(base, "init", "-q", "-b", "main", str(self.upstream))
        (self.upstream / "archive_data").mkdir()
        commit(self.upstream, launcher.LEDGER, "initial\n")
        commit(self.upstream, "start_offline.py", "# original")
        launcher.git(base, "clone", "-q", str(self.upstream), str(self.root))
        self.head = launcher.git(self.root, "rev-parse", "HEAD")
        url = launcher.git(self.root, "remote", "get-url", "origin")
        self.local_origin = patch.object(launcher, "ORIGIN", re.compile(re.escape(url)))

    def test_update_requires_consent_and_keeps_local_reviews(self):
        with self.local_origin:
            launcher.check(self.root, self.fail)  # Already current
            commit(self.upstream, "start_offline.py", "# updated")
            launcher.check(self.root, lambda _: "")
            self.assertEqual(launcher.git(self.root, "rev-parse", "HEAD"), self.head)
            ledger = self.root / launcher.LEDGER
            ledger.write_text("initial\nmy edit\n")
            (self.root / "Yang Launcher").mkdir()
            (self.root / "Yang Launcher" / "launcher.py").touch()
            launcher.check(self.root, lambda _: "Y")
            self.assertEqual((self.root / "start_offline.py").read_text(), "# updated")
            self.assertEqual(ledger.read_text(), "initial\nmy edit\n")

    def test_block_other_remote_branch_and_local_changes(self):
        commit(self.upstream, "start_offline.py", "# updated")
        launcher.check(self.root, self.fail)  # Local origin is blocked by default
        with self.local_origin:
            launcher.git(self.root, "switch", "-qc", "draft")
            launcher.check(self.root, self.fail)
            launcher.git(self.root, "switch", "-q", "main")
            (self.root / "start_offline.py").write_text("# mine")
            launcher.check(self.root, self.fail)
            launcher.git(self.root, "add", "start_offline.py")
            launcher.check(self.root, self.fail)
            self.assertEqual((self.root / "start_offline.py").read_text(), "# mine")

    def test_block_incoming_ledger_change(self):
        commit(self.upstream, launcher.LEDGER, "initial\nnew review\n")
        with self.local_origin:
            launcher.check(self.root, lambda _: "yes")
        self.assertEqual(launcher.git(self.root, "rev-parse", "HEAD"), self.head)

    def test_cannot_install_different_revision_than_confirmed(self):
        commit(self.upstream, "new", "first")

        def confirm(_):
            commit(self.upstream, "new", "second")
            return "yes"

        with self.local_origin:
            launcher.check(self.root, confirm)
        self.assertEqual(launcher.git(self.root, "rev-parse", "HEAD"), self.head)

    def test_no_merge_of_diverged_branches(self):
        commit(self.upstream, "new", "upstream")
        commit(self.root, "draft", "local")
        with self.local_origin:
            launcher.check(self.root, lambda _: "yes")
        self.assertFalse((self.root / "new").exists())
        self.assertEqual((self.root / "draft").read_text(), "local")

    def test_offline_still_opens_reader(self):
        (self.root / "archive_data/all_digital_edition.json").touch()
        with patch.object(launcher, "ROOT", self.root), patch("socket.socket"), \
                patch.object(launcher, "git", side_effect=OSError("offline")), \
                patch.object(subprocess, "call", return_value=0) as launch:
            self.assertEqual(launcher.main(), 0)
            launch.assert_called_once_with([sys.executable, "start_offline.py"], cwd=self.root)


if __name__ == "__main__":
    unittest.main()
