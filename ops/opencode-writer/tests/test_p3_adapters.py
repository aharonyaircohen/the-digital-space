#!/usr/bin/env python3
"""Relocated adapter fixtures: never call a real unit or installed runner."""
import argparse
import fcntl
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / 'p3'))
import adapters
import cli
import process
import profiles
from process import Result


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix='kod-p3-adapter-'))
        self.args = argparse.Namespace(profile='ocdev', job='fixture', sha='abcdef0',
                                       prompt=self.base / 'prompt', cwd=self.base, mac_contract=None)
        self.args.prompt.write_text('fixture')
        self.adapter = adapters.Adapter(self.args, self.base)
        uid_lookup = patch('pwd.getpwnam', return_value=argparse.Namespace(pw_uid=os.getuid()))
        uid_lookup.start()
        self.addCleanup(uid_lookup.stop)

    def test_ocdev_and_mac_collection_filter_guarded_patch_and_status(self):
        normal = (b'diff --git a/source.txt b/source.txt\n--- a/source.txt\n'
                  b'+++ b/source.txt\n@@ -1 +1 @@\n-before\n+after\n')
        guarded = (b'diff --git a/WRITER-RESULT.json b/WRITER-RESULT.json\n'
                   b'new file mode 100644\n--- /dev/null\n+++ b/WRITER-RESULT.json\n'
                   b'@@ -0,0 +1 @@\n+{}\n')
        for profile in ('ocdev', 'mac'):
            with self.subTest(profile=profile):
                self.args.profile = profile
                self.adapter.mac_prompt = 'fixture'
                self.adapter.contract = {'argv': ['{prompt}', '{model}']}
                def fake_run(command, out, err, seconds, **kw):
                    Path(out).write_bytes(normal + guarded if command[0] == adapters.ROOT_PULL else b'')
                    Path(err).write_bytes(b'HTTP 429')
                    if command[:2] == ['systemctl', 'show']:
                        Path(out).write_bytes(b'LoadState=loaded\nActiveState=inactive\n')
                    return Result(0 if command[0] == adapters.ROOT_PULL or command[0] == 'systemctl' else 1,
                                  .01, 'exit')
                def fake_copy(source, target, **kw):
                    if source.name == 'excluded-handoff.json':
                        raise FileNotFoundError()
                    if target is None:
                        return b'HTTP 429'
                    target.write_bytes(normal + guarded if source.name == 'latest.patch' else
                                       b' M source.txt\n?? WRITER-RESULT.json\n')
                with patch.object(adapters, 'run', side_effect=fake_run), \
                     patch.object(adapters, 'copy_regular', side_effect=fake_copy):
                    self.adapter.write('opencode/big-pickle', 2)
                self.assertEqual((self.base / 'latest.patch').read_bytes(), normal)
                self.assertNotIn(b'WRITER-', (self.base / 'status-after.txt').read_bytes())
                self.assertIn('WRITER-RESULT.json', self.adapter.last_excluded_handoff)

    def test_root_write_four_args_stop_and_pull_even_failure(self):
        calls = []
        def fake_run(command, out, err, seconds, **kw):
            calls.append(command)
            Path(out).write_bytes(b'')
            Path(err).write_bytes(b'')
            if command[0] == adapters.ROOT_LAUNCHER:
                kw['on_stop']()
                return Result(143, .01, 'signal')
            if command[:2] == ['systemctl', 'show']:
                Path(out).write_text('LoadState=loaded\nActiveState=inactive\n')
            return Result(0, .01, 'exit')
        with patch.object(adapters, 'run', side_effect=fake_run), patch.object(adapters, 'copy_regular'):
            result = self.adapter.write('opencode/big-pickle', 2)
        self.assertEqual(result.rc, 143)
        self.assertEqual(calls[0], [adapters.ROOT_LAUNCHER, self.adapter.owned_job, 'abcdef0',
                                   str(self.args.prompt), 'opencode/big-pickle'])
        self.assertIn(['systemctl', 'stop', 'ocdev-job-' + self.adapter.owned_job], calls)
        self.assertEqual(calls[-1], [adapters.ROOT_PULL, self.adapter.owned_job])

    def test_mac_explicit_verified_contract_and_collect_after_failure(self):
        self.args.profile = 'mac'
        self.args.mac_contract = self.base / 'contract'
        self.args.mac_contract.write_text(json.dumps({'verified_by': 'fixture human',
                                                     'argv': ['{prompt}', '{model}', '--job', '{job}']}))
        self.adapter.validate_write()
        calls = []
        def fake_run(command, *args, **kw):
            calls.append(command)
            return Result(7, .01, 'exit')
        with patch.object(adapters, 'run', side_effect=fake_run), patch.object(adapters, 'copy_regular') as copied:
            result = self.adapter.write('opencode/big-pickle', 2)
        self.assertEqual(result.rc, 7)
        self.assertEqual(calls[0], ['/Users/yac/Projects/opencode-zen/run-job.sh', 'fixture',
                                   'opencode/big-pickle', '--job', 'fixture'])
        self.assertEqual(copied.call_count, 2)
        for call in copied.call_args_list:
            self.assertEqual(call.kwargs['expected_uid'], os.getuid())

    def root_run(self, state, stop_rc=1, state_rc=0):
        self.calls = []
        def fake(command, out, err, seconds, **kw):
            self.calls.append(command)
            Path(out).write_bytes(b'')
            Path(err).write_bytes(b'diagnostic\n')
            if command[0] == adapters.ROOT_LAUNCHER:
                return Result(7, .01, 'exit')
            if command[:2] == ['systemctl', 'show']:
                Path(out).write_text(state)
                return Result(state_rc, .01, 'exit')
            return Result(stop_rc if command[:2] == ['systemctl', 'stop'] else 0, .01, 'exit')
        return fake

    def test_writer_stop_failure_blocks_all_collection(self):
        with patch.object(adapters, 'run', side_effect=self.root_run('LoadState=loaded\nActiveState=active\n')), patch.object(adapters, 'copy_regular') as copied:
            result = self.adapter.write('opencode/big-pickle', 2)
        self.assertEqual(result.rc, 7)
        self.assertEqual(result.reason, 'unit-not-quiescent')
        self.assertFalse(self.adapter.collection_ok)
        self.assertFalse(any(c[0] == adapters.ROOT_PULL for c in self.calls))
        copied.assert_not_called()
        diagnostic = json.loads((self.base / 'unit.finalization.json').read_text())
        self.assertEqual(diagnostic['stop']['rc'], 1)
        self.assertEqual(diagnostic['state']['rc'], 0)
        self.assertFalse(diagnostic['quiescent'])
        self.assertEqual(json.loads((self.base / 'unit.process.json').read_text())['rc'], 7)
        self.assertEqual((self.base / 'unit.stop.stderr').read_bytes(), b'diagnostic\n')

    def test_unknown_state_blocks_collection_even_stop_success(self):
        for state, rc in (('', 1), ('LoadState=loaded\nActiveState=unknown\n', 0),
                          ('LoadState=loaded\nActiveState=inactive\n', 1)):
            with self.subTest(state=state, rc=rc), patch.object(adapters, 'run', side_effect=self.root_run(state, 0, rc)), patch.object(adapters, 'copy_regular') as copied:
                result = self.adapter.write('opencode/big-pickle', 2)
                self.assertEqual(result.reason, 'unit-not-quiescent')
                copied.assert_not_called()
                self.assertFalse(any(c[0] == adapters.ROOT_PULL for c in self.calls))

    def test_independent_quiescence_allows_collection_after_nonzero_stop(self):
        for state in ('LoadState=loaded\nActiveState=inactive\n', 'LoadState=not-found\nActiveState=inactive\n'):
            with self.subTest(state=state), patch.object(adapters, 'run', side_effect=self.root_run(state)), patch.object(adapters, 'copy_regular') as copied:
                result = self.adapter.write('opencode/big-pickle', 2)
                self.assertEqual(result.rc, 7)
                self.assertEqual(result.reason, 'exit')
                self.assertTrue(self.adapter.collection_ok)
                self.assertTrue(any(c.args[0].name == 'status-after.txt' for c in copied.call_args_list))
                self.assertTrue(all(c.kwargs['expected_uid'] == os.getuid() for c in copied.call_args_list))

    def test_probe_stop_failure_after_answer_cancels_future_calls_and_writer(self):
        self.args.command = 'write'
        self.args.failed_rounds_evidence = None
        probes = []
        def fake(command, out, err, seconds, **kw):
            Path(out).write_bytes(b'')
            Path(err).write_bytes(b'probe diagnostic\n')
            if command[:2] == ['systemctl', 'stop']:
                return Result(1, .01, 'exit')
            if command[:2] == ['systemctl', 'show']:
                Path(out).write_text('LoadState=loaded\nActiveState=' + ('active' if len(probes) == 2 else 'inactive') + '\n')
                return Result(0, .01, 'exit')
            if command[2] == 'catalog':
                Path(out).write_text('\n'.join(profiles.ZEN))
                return Result(0, .01, 'exit')
            probes.append(command)
            if len(probes) == 2:
                kw['on_stop']()
                return Result(124, .01, 'timeout')
            Path(out).write_text('{"type":"text","part":{"type":"text","text":"KOD_PROBE_OK"}}')
            return Result(0, .01, 'exit')
        with patch.object(adapters.os, 'geteuid', return_value=0), patch.object(adapters, 'run', side_effect=fake), patch.object(cli, 'run', side_effect=fake, create=True), patch.object(adapters.Adapter, 'validate_write'), patch.object(adapters.Adapter, 'write', return_value=Result(0, .01, 'exit')) as writer:
            self.assertEqual(cli.execute(self.args, self.base), 1)
        self.assertEqual(len(probes), 2)
        writer.assert_not_called()
        metadata = json.loads((self.base / 'result.json').read_text())
        self.assertTrue(metadata['cancelled'])
        self.assertEqual(metadata['selected'], profiles.ZEN[0])
        self.assertIn('\t124\t', (self.base / 'probes.tsv').read_text())

    def test_model_command_refuses_non_root_before_running_anything(self):
        with patch.object(adapters.os, 'geteuid', return_value=1000), \
             patch.object(adapters, 'run', side_effect=AssertionError('must not run')) as run:
            with self.assertRaisesRegex(ValueError, 'ocdev requires root'):
                self.adapter.model_command('opencode/big-pickle')
            with self.assertRaisesRegex(ValueError, 'ocdev requires root'):
                self.adapter.run_model('opencode/big-pickle', self.base / 'out',
                                       self.base / 'err', 1)
            run.assert_not_called()

    def test_copy_owner_checked_before_read_and_valid_owner_retained(self):
        source, target = self.base / 'status', self.base / 'copy'
        source.write_bytes(b'fixture status\x00\xff')
        real_fdopen = os.fdopen
        streams = []
        def opened(*args, **kwargs):
            stream = real_fdopen(*args, **kwargs)
            spy = MagicMock(wraps=stream)
            spy.__enter__.return_value = spy
            spy.__exit__.side_effect = lambda *unused: stream.close()
            streams.append(spy)
            return spy
        with patch.object(adapters.os, 'fdopen', side_effect=opened):
            with self.assertRaises(ValueError):
                adapters.copy_regular(source, target, expected_uid=os.getuid() + 1)
        streams[0].read.assert_not_called()
        self.assertFalse(target.exists())
        adapters.copy_regular(source, target, expected_uid=os.getuid())
        self.assertEqual(target.read_bytes(), source.read_bytes())

    def test_copy_rejects_parent_leaf_symlinks_and_special_files(self):
        source = self.base / 'status'
        source.write_text('fixture')
        leaf, parent, fifo = self.base / 'leaf', self.base / 'parent', self.base / 'fifo'
        leaf.symlink_to(source)
        parent.symlink_to(self.base, target_is_directory=True)
        os.mkfifo(fifo)
        for path in (leaf, parent / 'status', fifo):
            with self.subTest(path=path), self.assertRaises((OSError, ValueError)):
                adapters.copy_regular(path, self.base / 'copy', expected_uid=os.getuid())

    def test_callback_exception_still_reaps_local_process(self):
        real_popen = subprocess.Popen
        children = []
        def spawn(*args, **kwargs):
            child = real_popen(*args, **kwargs)
            children.append(child)
            return child
        def failed_callback():
            raise ValueError('finalization callback failed')
        with patch.object(process.subprocess, 'Popen', side_effect=spawn):
            with self.assertRaisesRegex(ValueError, 'finalization callback failed'):
                process.run(['bash', '-c', 'sleep 30'], self.base / 'out', self.base / 'err', .05, on_stop=failed_callback)
        # Assert first; clean the disposable child if the pre-fix implementation leaked it.
        alive = children[0].poll() is None or process.group_alive(children[0].pid)
        if alive:
            os.killpg(children[0].pid, 9)
            children[0].wait(timeout=2)
        self.assertFalse(alive, 'callback failure leaked managed process')

    def test_actual_root_shell_command_env_sandbox_and_lock_fds(self):
        launcher = self.base / 'launcher'
        launcher.write_text('acquire_packaging_lock() { exec {packaging_lock_fd}<>"' + str(self.base / 'packaging') + '"; flock -sn "$packaging_lock_fd"; }\n')
        policy = self.base / 'policy'
        shutil.copy2(SOURCE / 'sandbox/ocdev-sandbox.sh', policy)
        capture = self.base / 'capture'
        (self.base / 'clone-lock').touch()
        definitions = '''systemd-run() { printf '%s\\n' "$@" > "''' + str(capture) + '''"; }
'''
        shell = (SOURCE / 'p3/root-probe.sh').read_text()
        shell = shell.replace('source /usr/local/bin/ocdev-run-job', 'source ' + str(launcher))
        shell = shell.replace('source /usr/local/lib/ocdev-sandbox.sh', 'source ' + str(policy))
        shell = shell.replace('/home/ocdev/.job.lock', str(self.base / 'clone-lock'))
        shell = shell.replace('$EUID == 0', '1 == 1')
        fixture = self.base / 'probe.sh'
        fixture.write_text(shell.replace('set -euo pipefail', 'set -euo pipefail\n' + definitions))
        result = subprocess.run(['bash', str(fixture), 'probe', 'opencode/big-pickle', 'ocdev-probe-' + 'a' * 32], capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        args = capture.read_text().splitlines()
        for required in ('--uid=ocdev', '--gid=ocdev', 'RestrictSUIDSGID=yes', 'KillMode=control-group',
                         'WorkingDirectory=/home/ocdev/scratch', '/usr/bin/env', '-i', 'HOME=/home/ocdev'):
            self.assertIn(required, args)
        joined = '\n'.join(args)
        self.assertIn('--format json', joined)
        self.assertIn('opencode/big-pickle', joined)
        self.assertNotIn('REVIEW_PROVIDER_SECRET', capture.read_text())
        # Execute the captured unit payload with local binaries, preserving its
        # env -i boundary. The deployed helper must be in sandbox-visible /home.
        payload = args[args.index('/bin/bash') + 2]
        self.assertIn('source /home/ocdev/bin/job-tmp.sh', payload)
        tool = self.base / 'unit-tool'
        scratch_log = self.base / 'unit-tmp'
        tool.write_text('#!/bin/bash\nprintf "%s" "$TMPDIR" > "' + str(scratch_log) + '"\nexit 42\n')
        tool.chmod(0o755)
        payload = payload.replace('/home/ocdev/bin/job-tmp.sh', str(SOURCE / 'p3/job-tmp.sh'))
        payload = payload.replace('/home/ocdev/.opencode/bin/opencode', str(tool))
        executed = subprocess.run(['/usr/bin/env', '-i', 'PATH=/usr/bin:/bin',
                                   '/bin/bash', '-c', payload, '--', 'ocdev-probe-' + 'a' * 32],
                                  capture_output=True)
        self.assertEqual(executed.returncode, 42, executed.stderr)
        self.assertFalse(Path(scratch_log.read_text()).exists())
        result = subprocess.run(['bash', str(fixture), 'probe', 'nvidia-free/nemotron-3-ultra', 'ocdev-probe-' + 'a' * 32], capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('{packaging_lock_fd}>&- {clone_fd}>&-', shell)
        capture.write_text('no request')
        with (self.base / 'clone-lock').open('r+') as holder:
            fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = subprocess.run(['bash', str(fixture), 'probe', 'opencode/big-pickle',
                                     'ocdev-probe-' + 'b' * 32], capture_output=True, timeout=4)
            self.assertEqual(result.returncode, 3)
            self.assertEqual(capture.read_text(), 'no request')


if __name__ == '__main__':
    unittest.main()
