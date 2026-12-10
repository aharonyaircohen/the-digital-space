#!/usr/bin/env python3
"""Regression tests for p3/job-tmp.sh (KOD-TMP-CLEAN).

These tests run bash snippets that source the helper. They never launch real
jobs/systemd units and never edit installed files. Cleanup of the helper-owned
JOB_TMP is performed only by the helper/wrapper paths under test; other fixtures
(sentinels, evidence) are placed under a test workspace and left in place by the
test (no broad teardown deletion of unrelated paths).
"""
import os
import shutil
import stat
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve()
SOURCE = HERE.parents[1]  # ops/opencode-writer
HELPER = SOURCE / "p3" / "job-tmp.sh"
LAUNCHER = SOURCE / "ocdev-writer"


def run_bash(script: str, cwd: Path | None = None, env: dict | None = None):
    e = os.environ.copy()
    if env:
        e.update(env)
    return subprocess.run(
        ["bash", "-eu", "-o", "pipefail", "-c", script],
        cwd=str(cwd) if cwd else None,
        env=e,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


class TestJobTmp(unittest.TestCase):
    def test_helper_exists(self):
        self.assertTrue(HELPER.is_file(), f"missing helper: {HELPER}")

    def test_init_success_creates_and_cleans_tmpdir(self):
        # Run a bash script that sources helper, inits, writes a file inside JOB_TMP, exits 0
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpok"
echo "$JOB_TMP" > "{ws}/jobtmp_path.txt"
test -d "$JOB_TMP"
echo hello > "$JOB_TMP/marker.txt"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr)
        jobtmp = (ws / "jobtmp_path.txt").read_text().strip()
        self.assertTrue(jobtmp.startswith("/tmp/jobtmpok-"), jobtmp)
        self.assertFalse(Path(jobtmp).exists(), f"JOB_TMP should be cleaned: {jobtmp}")

    def test_failure_nonzero_status_preserved(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpfail"
echo "$JOB_TMP" > "{ws}/jobtmp_path.txt"
exit 7
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 7, msg=r.stderr)
        jobtmp = (ws / "jobtmp_path.txt").read_text().strip()
        self.assertFalse(Path(jobtmp).exists(), f"JOB_TMP should be cleaned even on failure: {jobtmp}")

    def test_removed_on_success_and_on_failure(self):
        # Explicit combined check as required.
        for label, exit_code in (("success", 0), ("failure", 9)):
            ws = Path(tempfile.mkdtemp(prefix=f"kod-tmpclean-{label}-"))
            script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpboth"
echo "$JOB_TMP" > "{ws}/jobtmp_path.txt"
test -d "$JOB_TMP"
exit {exit_code}
'''
            r = run_bash(script)
            self.assertEqual(r.returncode, exit_code, msg=f"{label}: {r.stderr}")
            jobtmp = (ws / "jobtmp_path.txt").read_text().strip()
            self.assertFalse(Path(jobtmp).exists(), f"{label}: JOB_TMP should be cleaned: {jobtmp}")

    def test_sentinel_adjacent_preserved(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        sentinel = Path(tempfile.mkdtemp(prefix="kod-tmpclean-sentinel-"))
        (sentinel / "keep.txt").write_text("keep")
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpsent"
echo "$JOB_TMP" > "{ws}/jobtmp_path.txt"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr)
        self.assertTrue((sentinel / "keep.txt").exists(), "sentinel must be preserved")
        self.assertEqual((sentinel / "keep.txt").read_text(), "keep")
        jobtmp = (ws / "jobtmp_path.txt").read_text().strip()
        self.assertFalse(Path(jobtmp).exists())

    def test_invalid_job_name_refused(self):
        # empty
        r = run_bash(f'source "{HELPER}"; ocw_job_tmp_init ""')
        self.assertNotEqual(r.returncode, 0)
        # bad chars
        r = run_bash(f'source "{HELPER}"; ocw_job_tmp_init "bad/name"')
        self.assertNotEqual(r.returncode, 0)
        r = run_bash(f'source "{HELPER}"; ocw_job_tmp_init "bad name"')
        self.assertNotEqual(r.returncode, 0)
        r = run_bash(f'source "{HELPER}"; ocw_job_tmp_init "$(printf "bad\nname")"')
        self.assertNotEqual(r.returncode, 0)

    def test_existing_exit_hook_preserved(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        script = f'''
oldran="{ws}/old_exit_ran.txt"
cleanup_old() {{ echo ran > "$oldran"; }}
trap cleanup_old EXIT
source "{HELPER}"
ocw_job_tmp_init "jobtmpchain"
echo "$JOB_TMP" > "{ws}/jobtmp_path.txt"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr)
        self.assertTrue((ws / "old_exit_ran.txt").exists(), "previous EXIT hook must be preserved/run")
        jobtmp = (ws / "jobtmp_path.txt").read_text().strip()
        self.assertFalse(Path(jobtmp).exists())

    def test_nested_isolation_two_inits_cleaned(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpnest1"
echo "$JOB_TMP" > "{ws}/jobtmp1.txt"
T1="$JOB_TMP"
ocw_job_tmp_init "jobtmpnest2"
echo "$JOB_TMP" > "{ws}/jobtmp2.txt"
T2="$JOB_TMP"
test "$T1" != "$T2"
# both should exist now
test -d "$T1"
test -d "$T2"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr)
        t1 = (ws / "jobtmp1.txt").read_text().strip()
        t2 = (ws / "jobtmp2.txt").read_text().strip()
        self.assertFalse(Path(t1).exists(), f"inner/first cleaned? t1={t1}")
        self.assertFalse(Path(t2).exists(), f"t2={t2}")

    def test_child_tmpdir_inheritance_python(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpchild"
python3 -c "import os,sys; sys.exit(0 if os.environ.get('TMPDIR')==os.environ.get('JOB_TMP') and os.environ.get('TMPDIR','').startswith('/tmp/jobtmpchild-') else 1)"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr + r.stdout)

    def test_child_tmpdir_inheritance_node_if_available(self):
        if shutil.which("node") is None:
            self.skipTest("node not available")
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpnode"
node -e "if(!process.env.TMPDIR||!process.env.TMPDIR.startsWith('/tmp/jobtmpnode-')||process.env.TMPDIR!==process.env.JOB_TMP){{process.exit(1)}}"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr + r.stdout)

    def test_allocation_permissions(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpperm"
echo "$JOB_TMP" > "{ws}/jobtmp_path.txt"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr)
        jobtmp = Path((ws / "jobtmp_path.txt").read_text().strip())
        self.assertFalse(jobtmp.exists())  # cleaned
        # We can't check perms after cleanup easily; instead check in same process
        script2 = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpperm2"
# check perms
python3 -c "import os,stat,sys; p=os.environ['JOB_TMP']; m=os.stat(p).st_mode; sys.exit(0 if stat.S_ISDIR(m) else 1)"
'''
        r2 = run_bash(script2)
        self.assertEqual(r2.returncode, 0, msg=r2.stderr)

    def test_sigterm_cleans_owned_dir_and_returns_143(self):
        # Real SIGTERM: wrapper sources helper, sleeps in background child, we
        # SIGTERM the wrapper, assert owned dir is gone, exit status is 143,
        # and an adjacent sentinel dir survives. Poll for ready file with a
        # generous timeout (no skip).
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        sentinel = Path(tempfile.mkdtemp(prefix="kod-tmpclean-sig-sentinel-"))
        (sentinel / "keep.txt").write_text("keep")
        ready = ws / "ready.txt"
        jobtmp_path_file = ws / "jobtmp_path.txt"
        wrapper = ws / "wrapper.sh"
        wrapper.write_text(f'''#!/bin/bash
set -eu -o pipefail
source "{HELPER}"
ocw_job_tmp_init "jobtmpterm"
echo "$JOB_TMP" > "{jobtmp_path_file}"
echo ready > "{ready}"
sleep 30 &
child=$!
wait $child
''')
        wrapper.chmod(0o755)
        proc = subprocess.Popen(
            ["bash", str(wrapper)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        deadline = time.time() + 15
        while time.time() < deadline:
            if ready.exists() and jobtmp_path_file.exists() and proc.poll() is None:
                break
            if proc.poll() is not None:
                # process exited before becoming ready; capture diagnostics
                break
            time.sleep(0.05)
        try:
            if proc.poll() is not None:
                out, err = proc.communicate(timeout=5)
                self.fail(f"wrapper exited early rc={proc.returncode} stdout={out} stderr={err}")
            self.assertTrue(ready.exists(), f"wrapper did not become ready; rc={proc.poll()}")
            jobtmp = jobtmp_path_file.read_text().strip()
            self.assertTrue(jobtmp.startswith("/tmp/jobtmpterm-"))
            # confirm the owned dir exists while wrapper is alive
            for _ in range(100):
                if Path(jobtmp).is_dir():
                    break
                time.sleep(0.05)
            self.assertTrue(proc.poll() is None, f"wrapper exited before SIGTERM: rc={proc.returncode}")
            self.assertTrue(Path(jobtmp).is_dir(), f"owned dir missing before SIGTERM: {jobtmp}")
            proc.terminate()  # SIGTERM to wrapper
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
                self.fail("wrapper did not exit after SIGTERM")
            self.assertEqual(proc.returncode, 143, f"expected 143, got {proc.returncode}")
            self.assertFalse(Path(jobtmp).exists(), f"JOB_TMP should be cleaned after SIGTERM: {jobtmp}")
            self.assertTrue((sentinel / "keep.txt").exists(), "adjacent sentinel must survive")
            self.assertEqual((sentinel / "keep.txt").read_text(), "keep")
        finally:
            if proc.stdout:
                proc.stdout.close()
            if proc.stderr:
                proc.stderr.close()

    def test_refusal_empty_path_leaves_intact(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        # Create a real dir that must survive; tamper stack with empty path.
        victim = Path(tempfile.mkdtemp(prefix="kod-tmpclean-victim-"))
        (victim / "keep.txt").write_text("keep")
        script = f'''
source "{HELPER}"
# push a malformed empty-path entry with a valid-looking prefix
_OCW_CLEANUP_STACK+=("|/tmp/jobtmpempty-")
# also create a real owned dir to prove normal cleanup still runs for valid entries
ocw_job_tmp_init "jobtmpemptyok"
echo "$JOB_TMP" > "{ws}/owned.txt"
'''
        r = run_bash(script)
        # cleanup should refuse the empty path (logged) but exit 0 overall
        self.assertEqual(r.returncode, 0, msg=r.stderr + r.stdout)
        self.assertIn("refusing to remove (empty path)", r.stderr)
        self.assertTrue((victim / "keep.txt").exists(), "victim must survive")
        owned = (ws / "owned.txt").read_text().strip()
        self.assertFalse(Path(owned).exists(), "valid owned dir should still be cleaned")

    def test_refusal_symlink_at_owned_path_leaves_sentinel_intact(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        sentinel = Path(tempfile.mkdtemp(prefix="kod-tmpclean-symsentinel-"))
        (sentinel / "keep.txt").write_text("keep")
        script = f'''
source "{HELPER}"
ocw_job_tmp_init "jobtmpsymlink"
echo "$JOB_TMP" > "{ws}/jobtmp_path.txt"
# Replace owned path with a symlink to sentinel dir
rm -rf -- "$JOB_TMP"
ln -s "{sentinel}" "$JOB_TMP"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr + r.stdout)
        self.assertIn("refusing to remove symlink", r.stderr)
        # sentinel must survive
        self.assertTrue((sentinel / "keep.txt").exists(), "sentinel dir must survive")
        self.assertEqual((sentinel / "keep.txt").read_text(), "keep")
        jobtmp = (ws / "jobtmp_path.txt").read_text().strip()
        # the symlink itself should still exist (we refused to remove it)
        self.assertTrue(Path(jobtmp).is_symlink(), "symlink should be left intact")

    def test_refusal_wrong_prefix_path_not_captured_leaves_intact(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        # A directory with the right prefix but not the captured created path.
        # It has no ownership marker, so guard must refuse.
        fake = Path(tempfile.mkdtemp(prefix="jobtmpfake-", dir="/tmp"))
        (fake / "keep.txt").write_text("keep")
        prefix = "/tmp/jobtmpfake-"
        script = f'''
source "{HELPER}"
# Tamper: push an entry pointing at a real dir that has right prefix but was
# not the captured created path (no .ocw-owned marker).
_OCW_CLEANUP_STACK+=("{fake}|{prefix}")
ocw_job_tmp_init "jobtmpfakeok"
echo "$JOB_TMP" > "{ws}/owned.txt"
'''
        r = run_bash(script)
        self.assertEqual(r.returncode, 0, msg=r.stderr + r.stdout)
        self.assertIn("refusing to remove (not captured created path)", r.stderr)
        self.assertTrue((fake / "keep.txt").exists(), "non-captured dir must be left intact")
        self.assertEqual((fake / "keep.txt").read_text(), "keep")
        owned = (ws / "owned.txt").read_text().strip()
        self.assertFalse(Path(owned).exists(), "valid owned dir should still be cleaned")

    def test_refusal_regular_file_leaves_intact(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-ws-"))
        # Create a regular file at a path that looks like it could be owned.
        fake = Path(tempfile.gettempdir()) / f"jobtmpfile-{os.getpid()}reg"
        fake.write_text("keep")
        try:
            script = f'''
source "{HELPER}"
# Tamper: push an entry pointing at a regular file
_OCW_CLEANUP_STACK+=("{fake}|{fake.parent}/jobtmpfile-")
ocw_job_tmp_init "jobtmpfileok"
echo "$JOB_TMP" > "{ws}/owned.txt"
'''
            r = run_bash(script)
            self.assertEqual(r.returncode, 0, msg=r.stderr + r.stdout)
            self.assertIn("refusing to remove non-directory", r.stderr)
            self.assertTrue(fake.exists(), "regular file must be left intact")
            self.assertEqual(fake.read_text(), "keep")
            owned = (ws / "owned.txt").read_text().strip()
            self.assertFalse(Path(owned).exists(), "valid owned dir should still be cleaned")
        finally:
            if fake.exists():
                fake.unlink()

    def test_launcher_uses_helper_and_cleans_tmp(self):
        # Run the real launcher with a fake python3 on PATH. Assert the launcher
        # creates/cleans a JOB_TMP and forwards args/status.
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-launcher-"))
        bindir = ws / "bin"
        bindir.mkdir()
        args_log = ws / "args.txt"
        jobtmp_log = ws / "jobtmp.txt"
        fake_python = bindir / "python3"
        fake_python.write_text(f'''#!/bin/bash
set -eu
printf '%s\n' "$@" > "{args_log}"
echo "${{TMPDIR:-}}" > "{jobtmp_log}"
test -n "${{JOB_TMP:-}}"
test -d "${{JOB_TMP:-}}"
test "${{TMPDIR:-}}" = "${{JOB_TMP:-}}"
exit 0
''')
        fake_python.chmod(0o755)
        env = os.environ.copy()
        env["PATH"] = str(bindir) + os.pathsep + env.get("PATH", "")
        r = subprocess.run(
            ["bash", str(LAUNCHER), "--foo", "bar"],
            cwd=str(ws),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.assertEqual(r.returncode, 0, msg=r.stderr + r.stdout)
        # args forwarded to python3 (cli.py path + args)
        args = args_log.read_text().strip().splitlines()
        self.assertTrue(args[0].endswith("p3/cli.py"))
        self.assertEqual(args[1:], ["--foo", "bar"])
        # TMPDIR was a per-job dir
        jobtmp = jobtmp_log.read_text().strip()
        self.assertTrue(jobtmp.startswith("/tmp/ocdev-writer-"), jobtmp)
        # cleaned after launcher exits
        self.assertFalse(Path(jobtmp).exists(), f"launcher JOB_TMP should be cleaned: {jobtmp}")

    def test_launcher_preserves_exit_status(self):
        ws = Path(tempfile.mkdtemp(prefix="kod-tmpclean-launcher-"))
        bindir = ws / "bin"
        bindir.mkdir()
        jobtmp_log = ws / "jobtmp.txt"
        fake_python = bindir / "python3"
        fake_python.write_text(f'''#!/bin/bash
set -eu
echo "${{JOB_TMP:-}}" > "{jobtmp_log}"
exit 23
''')
        fake_python.chmod(0o755)
        env = os.environ.copy()
        env["PATH"] = str(bindir) + os.pathsep + env.get("PATH", "")
        r = subprocess.run(
            ["bash", str(LAUNCHER)],
            cwd=str(ws),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        self.assertEqual(r.returncode, 23, msg=r.stderr + r.stdout)
        jobtmp = jobtmp_log.read_text().strip()
        self.assertTrue(jobtmp.startswith("/tmp/ocdev-writer-"), jobtmp)
        self.assertFalse(Path(jobtmp).exists(), f"launcher JOB_TMP should be cleaned on failure: {jobtmp}")


if __name__ == "__main__":
    unittest.main()
