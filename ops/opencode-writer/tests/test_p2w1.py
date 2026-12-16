#!/usr/bin/env python3
"""Offline p2w1 regression: only newly created repositories/process groups.

Usage: python3 test_patch_preservation.py [runner-source]
Adapted from phase-a's original p2w1 diagnostic: same stop, interrupted add,
next reset and actual lost-content assertions. Fixture-only adaptations: /tmp,
subreaper cleanup, copying the Python sibling, and making the injected add hang
one-shot. The original hangs EVERY add and cannot model successful recovery on
retry; the same one-shot shim is used for baseline and candidate. Runner logic
is unchanged; no constant-presence assertion stands in for actual lost edits.
"""
import ctypes
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

SOURCE = Path(sys.argv.pop(1) if len(sys.argv) > 1 else str(Path(__file__).resolve().parents[1] / 'sandbox/run-job.sh')).resolve()
REAL_GIT = '/usr/bin/git'


def wait_for(path, child, seconds=5):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if path.exists():
            return
        if child.poll() is not None:
            raise AssertionError(f'runner ended {child.returncode} before {path}')
        time.sleep(0.01)
    raise AssertionError(f'deadline waiting for {path}')


class PatchPreservation(unittest.TestCase):
    def test_group_stop_during_staging_preserves_patch_before_next_reset(self):
        self.assertEqual(ctypes.CDLL(None).prctl(36, 1, 0, 0, 0), 0)
        root = Path(tempfile.mkdtemp(prefix='kodwrapperfix-p2w1-'))
        print(f'fixture={root}', flush=True)
        home = root / 'home'
        repo = home / 'work/the-digital-space'
        repo.mkdir(parents=True)
        for folder in ('in', 'out', 'bin', '.opencode/bin'):
            (home / folder).mkdir(parents=True, exist_ok=True)
        env = dict(os.environ, HOME=str(home), GIT_CONFIG_GLOBAL='/dev/null',
                   GIT_CONFIG_NOSYSTEM='1', GIT_AUTHOR_NAME='Fixture',
                   GIT_AUTHOR_EMAIL='fixture@example.invalid', GIT_COMMITTER_NAME='Fixture',
                   GIT_COMMITTER_EMAIL='fixture@example.invalid', OCDEV_SANDBOX='1',
                   FIXTURE_ROOT=str(root))

        def git(*args):
            return subprocess.check_output([REAL_GIT, '-C', str(repo), *args], env=env)

        git('init', '-q')
        (repo / 'tracked.txt').write_text('before\n')
        git('add', '-A')
        git('commit', '-qm', 'fixture base')
        base = git('rev-parse', 'HEAD').decode().strip()
        prompt = home / 'in/prompt.txt'
        prompt.write_text('fixture only')
        stub = home / '.opencode/bin/opencode'
        stub.write_text('''#!/bin/bash
set -eu
printf 'after\\n' > tracked.txt
printf 'untracked payload\\n' > new.txt
printf '\\x00\\x01\\x02' > binary.dat
: > "$FIXTURE_ROOT/edited"
exec sleep 60
''')
        stub.chmod(0o700)
        # Pause staging deterministically. Killing this helper models a snapshot
        # Git subprocess interrupted while a control group is stopping.
        shim = home / '.opencode/bin/git'
        shim.write_text('''#!/bin/bash
set -eu
printf '%s\\n' "$*" >> "$FIXTURE_ROOT/git-calls.txt"
case "$1" in remote|config|fetch) exit 0;; esac
if [[ $1 == add && ${FIXTURE_INTERRUPT_ADD:-} == 1 && ! -e $FIXTURE_ROOT/interrupted-once ]]; then
 : > "$FIXTURE_ROOT/interrupted-once"
 printf '%s\\n' "$$" > "$FIXTURE_ROOT/staging.pid"
 exec sleep 60
fi
exec /usr/bin/git "$@"
''')
        shim.chmod(0o700)
        source = SOURCE.read_text()
        helper = SOURCE.parent / 'writer-supervisor.py'
        if helper.exists():
            (root / helper.name).write_text(helper.read_text().replace('/home/ocdev', str(home)))
        runner = root / 'runner.sh'
        runner.write_text(source.replace('/home/ocdev', str(home)))
        (root / 'source.sha256').write_text(__import__('hashlib').sha256(SOURCE.read_bytes()).hexdigest()+'\n')
        child = subprocess.Popen(['bash', str(runner), str(prompt), base, 'opencode/hy4-flash-free', 'first'],
                                 env=dict(env, FIXTURE_INTERRUPT_ADD='1'), start_new_session=True,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            wait_for(root / 'edited', child)
            # Same initial stop signal as KillMode=control-group.
            os.killpg(child.pid, signal.SIGTERM)
            wait_for(root / 'staging.pid', child)
            staging_pid = int((root / 'staging.pid').read_text())
            os.kill(staging_pid, signal.SIGTERM)
            child.wait(timeout=5)
            patch = home / 'out/first/latest.patch'
            patch_bytes = patch.read_bytes() if patch.exists() else b''
            status = (home / 'out/first/status-after.txt').read_text()
            (root / 'observed.txt').write_text(
                f'runner_exit={child.returncode}\npatch_bytes={len(patch_bytes)}\n'
                f'exit_trap_ran={"end=" in status}\n'+status)
            changes_before = git('status', '--short').decode()
            # Replay the exact next-job destructive sequence on this fixture
            # only; retain outputs proving which edits disappear.
            reset_output = git('reset', '--hard') + git('clean', '-fdx') + git('checkout', '--detach', base)
            (root / 'next-reset.txt').write_bytes(reset_output)
            changes_after = git('status', '--short').decode()
            (root / 'before-after.txt').write_text(f'BEFORE\n{changes_before}AFTER\n{changes_after}')
            self.assertIn('tracked.txt', changes_before, 'fixture did not reproduce unsaved work')
            self.assertEqual(changes_after, '')
            self.assertEqual((repo / 'tracked.txt').read_text(), 'before\n')
            self.assertFalse((repo / 'new.txt').exists())
            self.assertIn('end=', status, 'must demonstrate EXIT trap ran')
            self.assertIn(b'diff --git a/tracked.txt', patch_bytes,
                          'p2w1: interrupted git add was ignored; empty patch published, next reset lost edits')
            self.assertIn(b'diff --git a/new.txt', patch_bytes)
            self.assertIn(b'GIT binary patch', patch_bytes)
        finally:
            # Kill only this test's newly created process group; retain files.
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            child.wait(timeout=5)
            group_file = home / 'out/first/writer.pgid'
            if group_file.exists():
                try:
                    os.killpg(int(group_file.read_text()), signal.SIGKILL)
                except ProcessLookupError:
                    pass
            until = time.monotonic() + 3
            while time.monotonic() < until:
                try:
                    pid, _ = os.waitpid(-1, os.WNOHANG)
                except ChildProcessError:
                    break
                if not pid:
                    time.sleep(0.01)


if __name__ == '__main__':
    unittest.main(verbosity=2)
