#!/usr/bin/env python3
"""KOD-113 offline regression tests for writer patch preservation.

Usage: python3 ops/opencode-writer/tests/test_patch_preservation.py [runner-source]

The runner source is *read*, never executed in place. Every test builds a
fresh, disposable fixture: a real Git repository, a stub `opencode`, a stub
`git` and a copied runner in which only the home/boundary paths are
substitute. No network, no systemd, no real services and no installed files
are touched. Fixtures are retained under /tmp so each failure
can be inspected; each test kills only the process groups it created.

The suite accepts the runner to exercise as argv[1] so the same tests can be
run against the base runner (expected to fail) and the candidate (expected to
pass). With no argument the candidate sandbox/run-job.sh is used.
"""

import ctypes
import fcntl
import hashlib
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

HERE = Path(__file__).resolve()
SOURCE = Path(
    sys.argv.pop(1)
    if len(sys.argv) > 1
    else str(HERE.parents[1] / 'sandbox' / 'run-job.sh')
).resolve()
REAL_GIT = '/usr/bin/git'

CAP_LINE = 'WRITER_CAP_SECONDS = 900'
CHECKPOINT_LINE = 'CHECKPOINT_SECONDS = 30'

# The stub writer edits one tracked file, one untracked file and one binary
# file. Every test that asserts preservation uses exactly this payload.
EDIT_BODY = r'''printf 'after\n' > tracked.txt
printf 'untracked payload\n' > new.txt
printf '\x00\x01\x02' > binary.dat
: > "$FIXTURE_ROOT/edited"
'''
SLEEP_BODY = 'exec sleep 60\n'
IDLE_BODY = ': > "$FIXTURE_ROOT/idle"\n'

# The first failing git add is deterministic: a marker makes it one-shot, so
# the runner's bounded retry can succeed without relying on timing sleeps.
GIT_SHIM = r'''#!/bin/bash
set -eu
printf '%s\n' "$*" >> "$FIXTURE_ROOT/git-calls.txt"
case "$1" in remote|config|fetch) exit 0;; esac
if [[ ${FIXTURE_FAIL_STATUS:-} == 1 && $1 == status ]]; then exit 43; fi
if [[ ${FIXTURE_FAIL_ADD:-} == 1 && $1 == add ]]; then exit 41; fi
if [[ -n ${FIXTURE_HANG_ADD_ONCE:-} && $1 == add && ! -e $FIXTURE_ROOT/hang-marker ]]; then
  : > "$FIXTURE_ROOT/hang-marker"
  printf '%s\n' "$$" > "$FIXTURE_ROOT/staging.pid"
  exec sleep 60
fi
if [[ ${FIXTURE_FAIL_DIFF:-} == 1 && $1 == diff && -e $FIXTURE_ROOT/diff-fail-now ]]; then exit 42; fi
exec /usr/bin/git "$@"
'''


class Fixture(unittest.TestCase):
    """One retained fixture: home, repo, stubs, copied runner and children."""

    def setUp(self):
        self.assertEqual(ctypes.CDLL(None).prctl(36, 1, 0, 0, 0), 0)
        self.root = Path(tempfile.mkdtemp(prefix='kod113-', dir=None))
        print(f'fixture={self.root}', flush=True)
        self.home = self.root / 'home'
        self.repo = self.home / 'work/the-digital-space'
        self.repo.mkdir(parents=True)
        for folder in ('in', 'out', 'bin', '.opencode/bin'):
            (self.home / folder).mkdir(parents=True, exist_ok=True)
        self.env = dict(
            os.environ,
            HOME=str(self.home),
            PATH=f'{self.home}/.opencode/bin:/usr/bin:/bin',
            GIT_CONFIG_GLOBAL='/dev/null',
            GIT_CONFIG_NOSYSTEM='1',
            GIT_AUTHOR_NAME='Fixture',
            GIT_AUTHOR_EMAIL='fixture@example.invalid',
            GIT_COMMITTER_NAME='Fixture',
            GIT_COMMITTER_EMAIL='fixture@example.invalid',
            OCDEV_SANDBOX='1',
            FIXTURE_ROOT=str(self.root),
            NO_COLOR='1',
            GIT_TERMINAL_PROMPT='0',
        )
        self.children = []
        self.entry_text = SOURCE.read_text()
        self.helper = SOURCE.parent / 'writer-supervisor.py'
        self.source_text = self.helper.read_text() if self.helper.exists() else self.entry_text
        self.base = self.init_repo()
        (self.home / 'in/prompt.txt').write_text('fixture only')
        self.write_stub(EDIT_BODY + SLEEP_BODY)
        self.write_git_shim()
        self.write_runner()

    def tearDown(self):
        # Kill only this fixture's process groups; never touch installed code
        # or any process the test did not create. Files are intentionally kept.
        for child in self.children:
            self.killpg(child, signal.SIGKILL)
        # Retain actual group handles, independent of timestamped job logs.
        for path in self.home.glob('out/*/writer.pgid'):
            try:
                os.killpg(int(path.read_text()), signal.SIGKILL)
            except ProcessLookupError:
                pass
        for child in self.children:
            child.wait(timeout=5)
        until = time.monotonic() + 3
        while time.monotonic() < until:
            try:
                pid, _ = os.waitpid(-1, os.WNOHANG)
            except ChildProcessError:
                break
            if not pid:
                time.sleep(0.01)
        for child in self.children:
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass

    # -- fixture construction -------------------------------------------------
    def git(self, *args, check=True):
        env = dict(self.env)
        env.pop('GIT_INDEX_FILE', None)  # helper must never see a snapshot index
        cmd = [REAL_GIT, '-C', str(self.repo), *args]
        if check:
            return subprocess.check_output(cmd, env=env)
        return subprocess.run(cmd, env=env, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT)

    def init_repo(self):
        self.git('init', '-q')
        (self.repo / 'tracked.txt').write_text('before\n')
        self.git('add', '-A')
        self.git('commit', '-qm', 'fixture base')
        return self.git('rev-parse', 'HEAD').decode().strip()

    def write_stub(self, body):
        stub = self.home / '.opencode/bin/opencode'
        stub.write_text('#!/bin/bash\nset -eu\n' + body)
        stub.chmod(0o700)

    def write_git_shim(self):
        shim = self.home / '.opencode/bin/git'
        shim.write_text(GIT_SHIM)
        shim.chmod(0o700)

    def write_runner(self, transforms=()):
        text = self.source_text
        for old, new in transforms:
            self.assertIn(old, text, f'fixture transform not applicable: {old}')
            text = text.replace(old, new, 1)
        (self.root / 'source.sha256').write_text(
            hashlib.sha256(SOURCE.read_bytes()).hexdigest() + '\n')
        self.runner = self.root / 'runner.sh'
        if self.helper.exists():
            (self.root / 'writer-supervisor.py').write_text(text.replace('/home/ocdev', str(self.home)))
            policy = SOURCE.parents[1] / 'p3' / 'write_policy.py'
            if policy.exists():
                (self.root / 'write_policy.py').write_text(policy.read_text())
            job_tmp = SOURCE.parents[1] / 'p3' / 'job-tmp.sh'
            if job_tmp.exists():
                (self.root / 'job-tmp.sh').write_text(job_tmp.read_text())
            text = self.entry_text
        self.runner.write_text(text.replace('/home/ocdev', str(self.home)))
        return self.runner

    def start(self, job, env_extra=None, model='opencode/hy4-flash-free'):
        err = open(self.root / f'{job}.stderr', 'wb')
        out = open(self.root / f'{job}.stdout', 'wb')
        child = subprocess.Popen(
            ['bash', str(self.runner), str(self.home / 'in/prompt.txt'),
             self.base, model, job],
            env=dict(self.env, **(env_extra or {})),
            start_new_session=True, stdout=out, stderr=err)
        err.close()
        out.close()
        self.children.append(child)
        return child

    # -- observation helpers --------------------------------------------------
    def patch(self, job):
        path = self.home / 'out' / job / 'latest.patch'
        return path.read_bytes() if path.exists() else b''

    def status(self, job):
        path = self.home / 'out' / job / 'status-after.txt'
        return path.read_text(errors='replace') if path.exists() else ''

    def job_log(self, job):
        path = self.home / 'out' / job / 'job.log'
        return path.read_text(errors='replace') if path.exists() else ''

    def state(self):
        path = self.home / '.job-state'
        return path.read_text().strip() if path.is_file() else ''

    def observe(self, name, text):
        (self.root / name).write_text(text)
        return text

    def wait_until(self, predicate, child, seconds=10, description='condition'):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            if predicate():
                return
            if child.poll() is not None:
                raise AssertionError(
                    f'runner ended {child.returncode} before {description}')
            time.sleep(0.01)
        raise AssertionError(f'deadline waiting for {description}')

    def killpg(self, child, sig):
        try:
            os.killpg(child.pid, sig)
        except ProcessLookupError:
            pass

    def wait_child(self, child, timeout=15):
        try:
            return child.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            self.killpg(child, signal.SIGKILL)
            child.wait(timeout=5)
            raise AssertionError('runner did not exit within deadline')

    def assert_payload(self, patch, context):
        for needle in (b'diff --git a/tracked.txt', b'diff --git a/new.txt',
                       b'GIT binary patch'):
            self.assertIn(needle, patch, f'{context}: missing {needle!r}')


class PatchPreservation(Fixture):
    # p2w1: interrupted git add during a control-group stop, followed by the
    # next job's destructive reset. The one-shot hang is injected in the
    # fixture shim; the runner must retry and atomically publish a full patch.
    def test_group_stop_during_staging_preserves_patch_before_next_reset(self):
        child = self.start(
            'first', env_extra={'FIXTURE_HANG_ADD_ONCE': '1'})
        try:
            self.wait_until(lambda: (self.root / 'edited').exists(), child,
                            description='writer edits')
            self.killpg(child, signal.SIGTERM)  # same initial signal as KillMode
            self.wait_until(lambda: (self.root / 'staging.pid').exists(), child,
                            description='interrupted git add')
            staging_pid = int((self.root / 'staging.pid').read_text())
            os.kill(staging_pid, signal.SIGTERM)
            rc = self.wait_child(child)
            patch = self.patch('first')
            status = self.status('first')
            self.observe(
                'observed.txt',
                f'runner_exit={rc}\npatch_bytes={len(patch)}\n'
                f'exit_trap_ran={"end=" in status}\n' + status)
            self.assertIn('end=', status, 'EXIT finalization did not run')
            self.assert_payload(patch, 'interrupted staging')
            self.assertTrue((self.root / 'hang-marker').exists(),
                            'fixture did not inject the one-time add hang')
            self.assertNotEqual(rc, 0, 'stop must not be reported as success')

            changes_before = self.git('status', '--short').decode()
            # Replay the next job's destructive sequence on this fixture only.
            self.git('reset', '--hard')
            self.git('clean', '-fdx')
            self.git('checkout', '--detach', self.base)
            changes_after = self.git('status', '--short').decode()
            self.observe(
                'before-after.txt',
                f'BEFORE\n{changes_before}AFTER\n{changes_after}')
            self.assertEqual(changes_after, '')
            self.assertEqual((self.repo / 'tracked.txt').read_text(), 'before\n')
            self.assertFalse((self.repo / 'new.txt').exists())
            self.assertEqual(self.patch('first'), patch,
                             'next reset changed the published patch')
        finally:
            self.killpg(child, signal.SIGKILL)

    def test_handoff_file_in_unowned_tree_blocks_setup_and_stays_in_place(self):
        protocol = self.repo / 'WRITER-RESULT.json'
        protocol.write_text('model-result')
        self.write_stub('exit 0')
        self.write_runner()
        child = self.start('guard-unowned')
        self.assertNotEqual(child.wait(timeout=10), 0)
        self.assertEqual(protocol.read_text(), 'model-result')

    def test_owned_handoff_files_survive_next_setup(self):
        self.write_stub("mkdir -p nested; printf guard > nested/WRITER-RESULT.json; printf request > WRITER-REQUEST.json")
        self.write_runner()
        first = self.start('guard-first')
        self.assertEqual(first.wait(timeout=10), 0)
        self.write_stub('exit 0')
        second = self.start('guard-second')
        self.assertEqual(second.wait(timeout=10), 0)
        self.assertEqual((self.repo / 'nested/WRITER-RESULT.json').read_text(), 'guard')
        self.assertEqual((self.repo / 'WRITER-REQUEST.json').read_text(), 'request')
        self.assertNotIn(b'WRITER-', (self.home / 'out/guard-second/latest.patch').read_bytes())
        self.assertNotIn(b'?? WRITER-', (self.home / 'out/guard-second/status-after.txt').read_bytes())

    def test_normal_exit_preserves_patch_without_touching_real_index(self):
        self.write_stub(EDIT_BODY)  # writer edits and exits normally
        child = self.start('first')
        rc = self.wait_child(child)
        patch = self.patch('first')
        self.observe('observed.txt', f'exit={rc}\npatch_bytes={len(patch)}\n')
        self.assertEqual(rc, 0)
        self.assert_payload(patch, 'normal exit')
        self.assertIn('patch_status=ok', self.status('first'))
        # A private alternate index must leave the repository index untouched.
        self.assertEqual(
            self.git('diff', '--cached', '--name-only').decode(), '')

    def test_manual_stop_preserves_patch(self):
        child = self.start('first')
        self.wait_until(lambda: (self.root / 'edited').exists(), child,
                        description='writer edits')
        os.kill(child.pid, signal.SIGINT)  # manual stop, runner process only
        rc = self.wait_child(child)
        patch = self.patch('first')
        self.observe('observed.txt', f'exit={rc}\npatch_bytes={len(patch)}\n')
        self.assert_payload(patch, 'manual stop')
        self.assertNotEqual(rc, 0)
        self.assertIn('stop=INT', self.job_log('first'))

    def test_timeout_preserves_patch_with_injected_short_cap(self):
        # Only the fixture copy gets a short cap; the installed/candidate cap
        # stays at 900 and is checked in test_cap_and_policy_invariants.
        self.write_runner(transforms=[(CAP_LINE, 'WRITER_CAP_SECONDS = 2')])
        child = self.start('first', {'WRITER_CAP_SECONDS': '99999', 'OCDEV_WRITER_CAP': '99999'})
        rc = self.wait_child(child, timeout=5)
        patch = self.patch('first')
        self.observe('observed.txt', f'exit={rc}\npatch_bytes={len(patch)}\n')
        self.assert_payload(patch, 'timeout')
        self.assertNotEqual(rc, 0)
        self.assertIn('writer_cap=2', self.job_log('first'))

    def test_periodic_checkpoint_survives_abrupt_runner_kill(self):
        self.write_runner(
            transforms=[(CHECKPOINT_LINE, 'CHECKPOINT_SECONDS = 1')])
        child = self.start('first')
        try:
            self.wait_until(lambda: bool(self.patch('first')), child,
                            description='periodic checkpoint patch')
            patch = self.patch('first')
            self.assert_payload(patch, 'periodic checkpoint')
            os.kill(child.pid, signal.SIGKILL)  # traps cannot run
            child.wait(timeout=5)
            self.observe('observed.txt', f'checkpoint_bytes={len(patch)}\n')
            self.assertEqual(self.patch('first'), patch,
                             'checkpoint patch truncated after SIGKILL')
        finally:
            self.killpg(child, signal.SIGKILL)

    def test_failed_add_blocks_reset_and_keeps_valid_patch(self):
        self.write_stub(EDIT_BODY)
        first = self.start('first')
        self.assertEqual(self.wait_child(first), 0)
        good_patch = self.patch('first')
        self.assert_payload(good_patch, 'baseline')

        # Unsaved work left behind by a previous, interrupted job.
        (self.repo / 'tracked.txt').write_text('unsaved-from-previous\n')
        second = self.start('second', env_extra={'FIXTURE_FAIL_ADD': '1'})
        rc = self.wait_child(second)
        self.observe('observed.txt',
                     f'first_patch={len(good_patch)}\nsecond_exit={rc}\n')
        self.assertNotEqual(rc, 0, 'failed preserve snapshot must fail closed')
        self.assertEqual(self.patch('first'), good_patch,
                         'failed snapshot truncated a valid patch')
        self.assertEqual((self.repo / 'tracked.txt').read_text(),
                         'unsaved-from-previous\n',
                         'destructive reset ran after a failed snapshot')
        self.assertTrue((self.repo / 'new.txt').exists())
        self.assertEqual(self.state(), 'first',
                         'state reassigned before previous work was saved')
        self.assertIn('patch_status=failed', self.status('second'))

    def test_failed_diff_keeps_checkpoint_patch_and_reports_failure(self):
        self.write_runner(
            transforms=[(CHECKPOINT_LINE, 'CHECKPOINT_SECONDS = 1')])
        child = self.start('first', env_extra={'FIXTURE_FAIL_DIFF': '1'})
        self.wait_until(lambda: bool(self.patch('first')), child,
                        description='checkpoint before diff failure')
        good_patch = self.patch('first')
        self.assert_payload(good_patch, 'checkpoint before diff failure')
        (self.root / 'diff-fail-now').touch()
        self.killpg(child, signal.SIGTERM)
        rc = self.wait_child(child)
        self.observe('observed.txt',
                     f'exit={rc}\npatch_bytes={len(self.patch("first"))}\n')
        self.assertNotEqual(rc, 0, 'failed diff must not be reported as success')
        self.assertEqual(self.patch('first'), good_patch,
                         'failed diff truncated a valid checkpoint patch')
        self.assertIn('patch_status=failed', self.status('first'))

    def test_previous_dirty_job_is_saved_before_next_reset(self):
        self.write_stub(EDIT_BODY)
        first = self.start('first')
        self.assertEqual(self.wait_child(first), 0)
        baseline = self.patch('first')
        self.assert_payload(baseline, 'first job')
        (self.repo / 'tracked.txt').write_text('unsaved-from-previous\n')

        self.write_stub(IDLE_BODY)  # next writer makes no changes
        second = self.start('second')
        rc = self.wait_child(second)
        self.assertIn('preserved_previous=first', self.job_log('second'))
        self.assertEqual(rc, 0)
        self.assertIn(b'unsaved-from-previous', self.patch('first'),
                      'next job reset discarded previous unsaved work')
        self.assertEqual(self.git('status', '--porcelain').decode(), '')
        self.assertEqual((self.repo / 'tracked.txt').read_text(), 'before\n')
        self.assertFalse((self.repo / 'new.txt').exists())
        self.assertEqual(self.state(), 'second')

    def test_invalid_state_blocks_destructive_reset(self):
        (self.repo / 'tracked.txt').write_text('unsaved-without-owner\n')
        state = self.home / '.job-state'
        state.symlink_to(self.root / 'attacker-state')  # must be rejected
        (self.root / 'attacker-state').write_text('first\n')
        child = self.start('first')
        rc = self.wait_child(child)
        self.assertNotEqual(rc, 0, 'symlinked state must fail closed')
        self.assertEqual((self.repo / 'tracked.txt').read_text(),
                         'unsaved-without-owner\n')
        self.assertFalse((self.home / 'out/first').exists())
        self.assertTrue(state.is_symlink())

    def test_job_lock_excludes_concurrent_runner(self):
        holder = self.start('holder')
        self.wait_until(lambda: (self.root / 'edited').exists(), holder,
                        description='holder writer')
        second = self.start('second')
        rc = self.wait_child(second)
        err = (self.root / 'second.stderr').read_text(errors='replace')
        self.observe('observed.txt', f'second_exit={rc}\n{err}')
        self.assertNotEqual(rc, 0)
        self.assertIn('another job is running', err)
        self.assertFalse((self.home / 'out/second').exists())

    def test_cap_and_policy_invariants(self):
        source = self.source_text
        self.assertIn(CAP_LINE, source, 'writer cap must be a fixed 900s')
        self.assertNotIn('WRITER_CAP_SECONDS=${', source)
        self.assertNotIn('OCDEV_WRITER_CAP', source)
        self.assertNotIn('/srv', source)
        self.assertIn('time.monotonic() + WRITER_CAP_SECONDS', source)
        self.assertIn('opencode/big-pickle', source)
        self.assertIn(r'opencode/[A-Za-z0-9._-]+-free', source)
        writer = (HERE.parents[1] / 'sandbox')
        launcher = (writer / 'ocdev-run-job').read_text()
        pull = (writer / 'ocdev-pull-patch').read_text()
        sandbox = (writer / 'ocdev-sandbox.sh').read_text()
        self.assertIn('VPS_BACKUP_PACKAGING_LOCK', launcher)
        self.assertIn('flock --shared', launcher)
        self.assertIn('OCDEV_BACKUP_LOCK_WAIT_SECONDS', launcher)
        self.assertIn('O_NOFOLLOW', pull)
        self.assertIn('KillMode=control-group', sandbox)
        self.assertIn('InaccessiblePaths=/srv', sandbox)

        self.write_stub(IDLE_BODY)
        child = self.start(
            'badmodel', model='opencode/gpt-4',
            env_extra={'WRITER_CAP_SECONDS': '1'})
        rc = self.wait_child(child)
        err = (self.root / 'badmodel.stderr').read_text(errors='replace')
        self.assertNotEqual(rc, 0)
        self.assertIn('only free Zen models allowed', err)
        self.assertFalse((self.home / 'out/badmodel').exists())


class StartupHandoff(Fixture):
    """Failed setup must never turn supervisor cleanup into writer reversion."""

    def prepare_previous(self):
        self.write_stub(EDIT_BODY)
        self.assertEqual(self.wait_child(self.start('first')), 0)
        saved = self.patch('first')
        self.assert_payload(saved, 'previous owner')
        self.write_stub(IDLE_BODY)
        return saved

    def assert_retry_preserves(self, saved):
        self.assertEqual(self.patch('first'), saved)
        self.assertEqual(self.wait_child(self.start('third')), 0)
        self.assertEqual(self.state(), 'third')
        self.assertEqual(self.patch('first'), saved)
        self.assertEqual(self.patch('third'), b'')

    def test_checkout_failure_after_reset_preserves_previous_on_retry(self):
        saved = self.prepare_previous()
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('exec /usr/bin/git',
            'if [[ $1 == checkout && ${FIXTURE_FAIL_CHECKOUT:-} == 1 ]]; then exit 44; fi\nexec /usr/bin/git'))
        self.assertNotEqual(self.wait_child(self.start('second', {'FIXTURE_FAIL_CHECKOUT': '1'})), 0)
        self.assertEqual(self.state(), 'handoff:first')
        self.assertEqual(self.git('status', '--porcelain'), b'')
        calls = (self.root / 'git-calls.txt').read_text()
        self.assertIn('reset --hard\nclean -fdx -e WRITER-RESULT.json -e WRITER-REQUEST.json\ncheckout --detach', calls)
        self.assert_retry_preserves(saved)

    def stop_during_setup(self, command):
        saved = self.prepare_previous()
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('case "$1" in remote|config|fetch) exit 0;; esac',
            f'if [[ $1 == {command} && ${{FIXTURE_STOP_SETUP:-}} == 1 ]]; then '
            'echo "$$" > "$FIXTURE_ROOT/setup.pid"; exec sleep 60; fi\n'
            'case "$1" in remote|config|fetch) exit 0;; esac'))
        child = self.start('second', {'FIXTURE_STOP_SETUP': '1'})
        self.wait_until(lambda: (self.root / 'setup.pid').exists(), child)
        os.kill(child.pid, signal.SIGTERM)
        self.assertEqual(self.wait_child(child), 143)
        self.assertFalse(Path('/proc/' + (self.root / 'setup.pid').read_text().strip()).exists())
        self.assertEqual(self.state(), 'first' if command == 'fetch' else 'handoff:first')
        self.assert_retry_preserves(saved)

    def test_stop_before_reset_preserves_previous_on_retry(self):
        self.stop_during_setup('fetch')

    def test_stop_after_reset_preserves_previous_on_retry(self):
        self.stop_during_setup('checkout')

    def state_publication_failure(self, transition):
        saved = self.prepare_previous()
        self.write_runner([("            publish(temporary, HOME / '.job-state')",
            "            if os.environ.get('FIXTURE_FAIL_STATE') == temporary.read_text().strip():\n"
            "                raise OSError('fixture state publication failure')\n"
            "            publish(temporary, HOME / '.job-state')")])
        self.assertNotEqual(self.wait_child(self.start('second', {'FIXTURE_FAIL_STATE': transition})), 0)
        self.assertIn('fixture state publication failure', self.job_log('second'))
        if transition == 'handoff:first':
            self.assertEqual(self.state(), 'first')
            self.assertEqual((self.repo / 'tracked.txt').read_text(), 'after\n')
            self.assertEqual((self.root / 'git-calls.txt').read_text().count('reset --hard'), 1)
        else:
            self.assertEqual(self.state(), 'handoff:first')
            self.assertEqual(self.git('status', '--porcelain'), b'')
        self.assert_retry_preserves(saved)

    def test_failed_handoff_publication_blocks_reset(self):
        self.state_publication_failure('handoff:first')

    def test_failed_owner_publication_preserves_previous_on_retry(self):
        self.state_publication_failure('second')

    def test_dirty_handoff_fails_closed_and_keeps_saved_artifact(self):
        saved = self.prepare_previous()
        # Fail clean after real reset, leaving the previous untracked files.
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('exec /usr/bin/git',
            'if [[ $1 == clean && ${FIXTURE_FAIL_CLEAN:-} == 1 ]]; then exit 44; fi\nexec /usr/bin/git'))
        self.assertNotEqual(self.wait_child(self.start('second', {'FIXTURE_FAIL_CLEAN': '1'})), 0)
        self.assertEqual(self.state(), 'handoff:first')
        calls = (self.root / 'git-calls.txt').read_text()
        self.assertNotEqual(self.wait_child(self.start('third')), 0)
        self.assertEqual(self.patch('first'), saved)
        self.assertEqual((self.repo / 'new.txt').read_text(), 'untracked payload\n')
        self.assertEqual((self.root / 'git-calls.txt').read_text().count('reset --hard'), calls.count('reset --hard'))


class ReviewRegressions(Fixture):
    def short_checkpoints(self):
        self.write_runner([(CHECKPOINT_LINE, 'CHECKPOINT_SECONDS = 0.1')])

    def test_missing_and_empty_state_fail_closed(self):
        for empty in (False, True):
            with self.subTest(empty=empty):
                state = self.home / '.job-state'
                if empty:
                    state.write_text('')
                    state.chmod(0o600)
                (self.repo / 'tracked.txt').write_text('UNSAVED\n')
                (self.repo / 'unowned').write_bytes(b'\x00untracked')
                self.write_stub(IDLE_BODY)
                rc = self.wait_child(self.start('empty' if empty else 'missing'))
                self.assertNotEqual(rc, 0)
                self.assertEqual((self.repo / 'tracked.txt').read_text(), 'UNSAVED\n')
                self.assertEqual((self.repo / 'unowned').read_bytes(), b'\x00untracked')
                self.assertNotIn('reset', (self.root / 'git-calls.txt').read_text())

    def test_orphan_checkpoint_cannot_publish_after_unlock(self):
        self.short_checkpoints()
        first = self.start('first', {'FIXTURE_HANG_ADD_ONCE': '1'})
        self.wait_until(lambda: (self.root / 'staging.pid').exists(), first)
        helper = int((self.root / 'staging.pid').read_text())
        self.killpg(first, signal.SIGTERM)
        self.wait_child(first)
        self.assertFalse(Path(f'/proc/{helper}').exists())
        with (self.home / '.job.lock').open('w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        self.write_stub(IDLE_BODY)
        self.assertEqual(self.wait_child(self.start('second')), 0)
        saved = self.patch('first')
        self.assert_payload(saved, 'recovered checkpoint')
        time.sleep(0.15)
        self.assertEqual(self.patch('first'), saved)

    def descendant_case(self, stopping):
        self.write_stub(EDIT_BODY + r'''
(trap '' TERM; echo "$BASHPID" > "$FIXTURE_ROOT/orphan.pid";
 while [[ ! -e $FIXTURE_ROOT/release ]]; do sleep 0.02; done
 printf 'LATE\n' > tracked.txt; touch "$FIXTURE_ROOT/late") &
while [[ ! -e $FIXTURE_ROOT/orphan.pid ]]; do sleep 0.01; done
''' + ('exec sleep 60\n' if stopping else 'exit 0\n'))
        child = self.start('first')
        if stopping:
            self.wait_until(lambda: (self.root / 'orphan.pid').exists(), child)
            os.kill(child.pid, signal.SIGTERM)
        self.wait_child(child)
        pid = int((self.root / 'orphan.pid').read_text())
        self.assertFalse(Path(f'/proc/{pid}').exists(), 'descendant not reaped')
        (self.root / 'release').touch()
        time.sleep(0.05)
        self.assertFalse((self.root / 'late').exists())
        self.assert_payload(self.patch('first'), 'descendant quiesced')

    def test_descendant_normal_leader_exit(self):
        self.descendant_case(False)

    def test_descendant_term_leader_exit(self):
        self.descendant_case(True)

    def test_complete_stop_has_one_deadline(self):
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('exec /usr/bin/git',
            'case "$1" in read-tree|add) sleep 2.8;; diff) sleep 2.8; exit 42;; esac\nexec /usr/bin/git'))
        child = self.start('first')
        self.wait_until(lambda: (self.root / 'edited').exists(), child)
        started = time.monotonic()
        os.kill(child.pid, signal.SIGTERM)
        self.wait_child(child, timeout=14.5)
        self.assertLess(time.monotonic() - started, 14.5)
        self.assertIn('patch_status=failed', self.status('first'))
        self.assertFalse(self.patch('first'))

    def test_status_failure_cannot_mean_clean_or_reset(self):
        self.write_stub(EDIT_BODY)
        self.assertEqual(self.wait_child(self.start('first')), 0)
        saved = self.patch('first')
        rc = self.wait_child(self.start('second', {'FIXTURE_FAIL_STATUS': '1'}))
        self.assertNotEqual(rc, 0)
        self.assertEqual(self.patch('first'), saved)
        self.assertEqual((self.repo / 'tracked.txt').read_text(), 'after\n')
        self.assertIn('patch_status=failed', self.status('second'))

    def test_final_status_failure_retains_checkpoint(self):
        self.short_checkpoints()
        child = self.start('first')
        self.wait_until(lambda: bool(self.patch('first')), child)
        saved = self.patch('first')
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('exec /usr/bin/git',
                        'if [[ $1 == status ]]; then exit 43; fi\nexec /usr/bin/git'))
        os.kill(child.pid, signal.SIGTERM)
        self.wait_child(child)
        self.assertEqual(self.patch('first'), saved)
        self.assertIn('patch_status=failed', self.status('first'))

    def test_reversion_replaces_previous_checkpoint(self):
        self.short_checkpoints()
        child = self.start('first')
        self.wait_until(lambda: bool(self.patch('first')), child)
        self.killpg(child, signal.SIGTERM)
        self.wait_child(child)
        self.git('reset', '--hard')
        self.git('clean', '-fdx')
        self.write_stub(IDLE_BODY)
        self.assertEqual(self.wait_child(self.start('second')), 0)
        self.assertEqual(self.patch('first'), b'')
        self.assertEqual(self.patch('second'), b'')
        calls = (self.root / 'git-calls.txt').read_text()
        self.assertGreaterEqual(calls.count('diff --cached --binary HEAD'), 3)

    def test_reversion_during_writer_replaces_checkpoint(self):
        self.short_checkpoints()
        self.write_stub(EDIT_BODY + r'''
while [[ ! -e $FIXTURE_ROOT/revert ]]; do sleep 0.01; done
printf 'before\n' > tracked.txt
rm new.txt binary.dat
''')
        child = self.start('first')
        self.wait_until(lambda: bool(self.patch('first')), child)
        (self.root / 'revert').touch()
        self.assertEqual(self.wait_child(child), 0)
        self.assertEqual(self.patch('first'), b'')

    def test_wrong_artifact_types_fail_even_for_empty_snapshot(self):
        for kind in ('directory', 'symlink', 'fifo'):
            with self.subTest(kind=kind):
                job = kind
                self.write_stub('''case "${FIXTURE_KIND}" in
 directory) mkdir "$HOME/out/$FIXTURE_KIND/latest.patch";;
 symlink) ln -s "$FIXTURE_ROOT/victim" "$HOME/out/$FIXTURE_KIND/latest.patch";;
 fifo) mkfifo "$HOME/out/$FIXTURE_KIND/latest.patch";;
esac
''')
                victim = self.root / 'victim'
                victim.write_bytes(b'valid old bytes')
                rc = self.wait_child(self.start(job, {'FIXTURE_KIND': kind}))
                self.assertNotEqual(rc, 0)
                self.assertIn('patch_status=failed', self.status(job))
                self.assertEqual(victim.read_bytes(), b'valid old bytes')
                artifact = self.home / 'out' / job / 'latest.patch'
                artifact.rmdir() if kind == 'directory' else artifact.unlink()

    def test_publication_failure_retains_bytes_and_blocks_reset(self):
        self.write_stub(EDIT_BODY)
        self.assertEqual(self.wait_child(self.start('first')), 0)
        saved = self.patch('first')
        helper = self.root / 'writer-supervisor.py'
        helper.write_text(helper.read_text().replace('os.replace(source, target)',
                        "raise OSError('fixture publication failure')"))
        rc = self.wait_child(self.start('second'))
        self.assertNotEqual(rc, 0)
        self.assertEqual(self.patch('first'), saved)
        self.assertEqual((self.repo / 'tracked.txt').read_text(), 'after\n')

    def test_staged_binary_and_untracked_bytes_round_trip(self):
        self.write_stub(EDIT_BODY + 'git add tracked.txt\n')
        self.assertEqual(self.wait_child(self.start('first')), 0)
        index = (self.repo / '.git/index').read_bytes()
        self.assertIn('tracked.txt', self.git('diff', '--cached', '--name-only').decode())
        patch = self.home / 'out/first/latest.patch'
        expected = {p: (self.repo / p).read_bytes() for p in ('tracked.txt', 'new.txt', 'binary.dat')}
        self.assertNotEqual(self.wait_child(self.start('second', {'FIXTURE_FAIL_ADD': '1'})), 0)
        self.assertEqual((self.repo / '.git/index').read_bytes(), index)
        self.git('reset', '--hard')
        self.git('clean', '-fdx')
        self.git('apply', '--check', str(patch))
        self.git('apply', str(patch))
        for name, value in expected.items():
            self.assertEqual((self.repo / name).read_bytes(), value)

    def test_fixture_teardown_cleans_detached_group(self):
        self.short_checkpoints()
        child = self.start('first')
        self.wait_until(lambda: (self.home / 'out/first/writer.pgid').exists(), child)
        pgid = int((self.home / 'out/first/writer.pgid').read_text())
        os.kill(child.pid, signal.SIGKILL)
        child.wait(timeout=3)
        self.tearDown()
        self.assertFalse(Path(f'/proc/{pgid}').exists())

    def test_empty_final_publication_failure_retains_valid_bytes(self):
        helper = self.root / 'writer-supervisor.py'
        helper.write_text(helper.read_text().replace('os.replace(source, target)',
            "if target.name == 'latest.patch': raise OSError('fixture publication failure')\n    os.replace(source, target)"))
        self.write_stub('printf saved > "$HOME/out/first/latest.patch"\n')
        self.assertNotEqual(self.wait_child(self.start('first')), 0)
        self.assertEqual(self.patch('first'), b'saved')
        self.assertIn('patch_status=failed', self.status('first'))

    def test_failed_diff_blocks_reset(self):
        self.write_stub(EDIT_BODY)
        self.assertEqual(self.wait_child(self.start('first')), 0)
        saved = self.patch('first')
        (self.root / 'diff-fail-now').touch()
        self.assertNotEqual(self.wait_child(self.start('second', {'FIXTURE_FAIL_DIFF': '1'})), 0)
        self.assertEqual(self.patch('first'), saved)
        self.assertEqual((self.repo / 'tracked.txt').read_text(), 'after\n')

    def test_unsafe_state_permissions_and_sandbox_gate(self):
        state = self.home / '.job-state'
        state.write_text('old')
        state.chmod(0o644)
        self.assertNotEqual(self.wait_child(self.start('badstate')), 0)
        self.assertFalse((self.home / 'out/badstate').exists())
        state.unlink()
        self.assertNotEqual(self.wait_child(self.start('badgate', {'OCDEV_SANDBOX': '0'})), 0)
        self.assertFalse((self.home / 'out/badgate').exists())
        self.write_stub(IDLE_BODY)
        self.assertEqual(self.wait_child(self.start('ok')), 0)
        self.assertEqual(state.stat().st_mode & 0o777, 0o600)
        self.assertEqual((self.home / 'out/ok/latest.patch').stat().st_mode & 0o777, 0o600)

    def test_helper_descendants_reaped_on_success(self):
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('exec /usr/bin/git', r'''if [[ $1 == add ]]; then
 (trap '' TERM; echo "$BASHPID" > "$FIXTURE_ROOT/helper-orphan.pid";
  while [[ ! -e $FIXTURE_ROOT/helper-release ]]; do sleep 0.02; done
  touch "$FIXTURE_ROOT/helper-late") &
 while [[ ! -e $FIXTURE_ROOT/helper-orphan.pid ]]; do sleep 0.01; done
fi
exec /usr/bin/git'''))
        self.write_stub(EDIT_BODY)
        self.assertEqual(self.wait_child(self.start('first')), 0)
        pid = int((self.root / 'helper-orphan.pid').read_text())
        self.assertFalse(Path(f'/proc/{pid}').exists())
        (self.root / 'helper-release').touch()
        time.sleep(0.05)
        self.assertFalse((self.root / 'helper-late').exists())

    def test_timeout_kills_term_ignoring_descendant(self):
        self.write_runner([(CAP_LINE, 'WRITER_CAP_SECONDS = 1')])
        self.write_stub(EDIT_BODY + r'''
(trap '' TERM; echo "$BASHPID" > "$FIXTURE_ROOT/orphan.pid"; exec sleep 60) &
exec sleep 60
''')
        child = self.start('first', {'WRITER_CAP_SECONDS': '99999'})
        self.wait_until(lambda: (self.root / 'orphan.pid').exists(), child)
        started = time.monotonic()
        self.assertEqual(self.wait_child(child, timeout=4), 124)
        self.assertLess(time.monotonic() - started, 3)
        self.assertFalse(Path('/proc/' + (self.root / 'orphan.pid').read_text().strip()).exists())
        self.assert_payload(self.patch('first'), 'timeout descendant')

    def test_interrupted_diff_retries_without_losing_payload(self):
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('exec /usr/bin/git', r'''if [[ $1 == diff && ! -e $FIXTURE_ROOT/diff-interrupted ]]; then
 touch "$FIXTURE_ROOT/diff-interrupted"
 echo "$$" > "$FIXTURE_ROOT/diff.pid"
 printf 'incomplete garbage'
 exec sleep 60
fi
exec /usr/bin/git'''))
        child = self.start('first')
        self.wait_until(lambda: (self.root / 'edited').exists(), child)
        os.kill(child.pid, signal.SIGTERM)
        self.wait_until(lambda: (self.root / 'diff.pid').exists(), child)
        os.kill(int((self.root / 'diff.pid').read_text()), signal.SIGTERM)
        self.wait_child(child)
        self.assert_payload(self.patch('first'), 'interrupted diff')
        self.assertNotIn(b'incomplete garbage', self.patch('first'))

    def test_hung_final_status_consumes_only_remaining_stop_budget(self):
        self.write_runner([('STOP_BUDGET_SECONDS = 12', 'STOP_BUDGET_SECONDS = 2'),
                           (CHECKPOINT_LINE, 'CHECKPOINT_SECONDS = 0.1')])
        child = self.start('first')
        self.wait_until(lambda: bool(self.patch('first')), child)
        saved = self.patch('first')
        shim = self.home / '.opencode/bin/git'
        shim.write_text(shim.read_text().replace('exec /usr/bin/git',
            'if [[ $1 == status ]]; then echo "$$" > "$FIXTURE_ROOT/status.pid"; exec sleep 60; fi\nexec /usr/bin/git'))
        started = time.monotonic()
        os.kill(child.pid, signal.SIGTERM)
        self.wait_child(child, timeout=3)
        self.assertLess(time.monotonic() - started, 3)
        self.assertEqual(self.patch('first'), saved)
        self.assertIn('patch_status=failed', self.status('first'))
        self.assertFalse(Path('/proc/' + (self.root / 'status.pid').read_text().strip()).exists())

    def test_generated_paths_are_ignored(self):
        for path in ('ops/opencode-writer/tests/kod113-example/home/out/latest.patch',
                     'ops/opencode-writer/tests/__pycache__/example.pyc'):
            result = subprocess.run([REAL_GIT, '-C', str(HERE.parents[3]),
                                     'check-ignore', '-q', path])
            self.assertEqual(result.returncode, 0, path)

    def test_existing_job_is_never_modified(self):
        out = self.home / 'out/first'
        out.mkdir()
        (out / 'status-after.txt').write_bytes(b'old status')
        self.assertNotEqual(self.wait_child(self.start('first')), 0)
        self.assertEqual((out / 'status-after.txt').read_bytes(), b'old status')

    def test_fixture_is_outside_source(self):
        self.assertFalse(self.root.is_relative_to(HERE.parents[1]))


if __name__ == '__main__':
    unittest.main(verbosity=2)
