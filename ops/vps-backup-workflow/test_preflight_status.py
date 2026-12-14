"""KOD-150: isolated admission and result-monitor regressions, no live backup."""
import contextlib
import datetime
import io
import json
import os
import pathlib
import signal
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

import runner
from test_backup import load_backup_functions


class FastPreflightTests(unittest.TestCase):
    def test_valid_sidecar_avoids_all_heavy_work_and_keeps_boundary(self):
        with tempfile.TemporaryDirectory() as td:
            base = pathlib.Path(td)
            metadata = base / 'metadata'
            metadata.mkdir()
            name = 'vps-full-20261212T020000Z.tar'
            (metadata / (name + '.json')).write_text(json.dumps(
                {'status': 'success', 'filename': name, 'bytes': 123}))
            ns = load_backup_functions()
            ns['BASE'] = base
            def forbidden(*args, **kwargs):
                self.fail('fast admission attempted a subprocess or filesystem scan')
            for key in ('run', 'scan_manifest', 'measure_space', 'classify_mounts', 'running_containerd_root'):
                ns[key] = forbidden
            required = 246 + ns['GIB']
            for free in (required - 1, required, required + 1):
                with self.subTest(free=free), patch.object(ns['shutil'], 'disk_usage',
                        return_value=types.SimpleNamespace(used=999, free=free)), \
                        patch.object(ns['time'], 'monotonic', side_effect=[10, 10.1, 10.2]):
                    result = ns['space_preflight']()
                self.assertEqual(result['required_bytes'], required)
                self.assertEqual(result['sufficient'], free >= required)
                self.assertEqual(result['occupied_basis'], 'filesystem-used')
                self.assertAlmostEqual(result['timings_seconds']['total'], .2)
                self.assertEqual(runner.validate_space_payload(result, 0 if free >= required else 10), result)

    def test_missing_corrupt_or_invalid_sidecar_retains_strict_fallback(self):
        for content in (None, 'broken', '{}', '[]'):
            with self.subTest(content=content), tempfile.TemporaryDirectory() as td:
                base = pathlib.Path(td)
                (base / 'metadata').mkdir()
                if content is not None:
                    (base / 'metadata' / 'vps-full-20261212T020000Z.tar.json').write_text(content)
                ns = load_backup_functions()
                ns['BASE'] = base
                commands = []
                def command(argv):
                    commands.append(argv)
                    output = {'findmnt': '{"filesystems": []}', 'docker': '{}'}[argv[0]]
                    if argv[1:3] in (['ps', '-aq'], ['volume', 'ls']):
                        output = ''
                    return types.SimpleNamespace(stdout=output.encode())
                ns['run'] = command
                ns['running_containerd_root'] = lambda: '/fixture-containerd'
                ns['classify_mounts'] = lambda *a: {'fixture': True}
                measured = []
                def measure(plan):
                    measured.append(plan)
                    return None, None, None, 200, 199
                ns['measure_space'] = measure
                with patch.object(ns['shutil'], 'disk_usage',
                                  return_value=types.SimpleNamespace(used=1, free=1000)):
                    result = ns['space_preflight']()
                self.assertEqual(measured, [{'fixture': True}])
                self.assertTrue(commands)
                self.assertEqual(result['required_bytes'], 200)
                self.assertEqual(result['free_bytes'], 199)
                self.assertEqual(result['occupied_basis'], 'manifest-blocks')
                self.assertFalse(result['sufficient'])

    def test_fast_measurement_failure_fails_closed(self):
        ns = load_backup_functions()
        ns['BASE'] = pathlib.Path('/fixture')
        ns['space_requirement'] = lambda _: {'basis': 'newest-sidecar'}
        with patch.object(ns['shutil'], 'disk_usage', side_effect=OSError('unavailable')):
            with self.assertRaises(OSError):
                ns['space_preflight']()


class ResultStatusTests(unittest.TestCase):
    def run_fixture(self, root, command=None, **kwargs):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            code = runner.work(root, command or [sys.executable, '-c', 'pass'],
                               [sys.executable, '-c', 'pass'], **kwargs)
        result = json.loads((root / 'runner-result.json').read_text())
        archived = json.loads((root / 'runner-results' / (result['invocation'] + '.json')).read_text())
        self.assertEqual(result, archived)
        self.assertIn('finished_at', result)
        self.assertEqual(result['exit_code'], code)
        event = json.loads(output.getvalue())
        self.assertEqual(event['status'], result['status'])
        self.assertEqual(event['invocation'], result['invocation'])
        self.assertEqual(event['exit_code'], code)
        return result

    def test_success_and_older_invocation_survive_next_failed_run(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            success = self.run_fixture(root)
            self.assertEqual(runner.read_status(root), (success, 0))
            failed = self.run_fixture(root, [sys.executable, '-c', 'raise SystemExit(1)'])
            self.assertEqual(runner.read_status(root), (failed, 1))
            self.assertEqual(runner.read_status(root, success['invocation']), (success, 0))
            self.assertNotEqual(success['invocation'], failed['invocation'])

    def test_skip_error_timeout_and_failed_executable_are_reported(self):
        insufficient = json.dumps({'free_bytes': 1, 'occupied_disk_bytes': 2,
                                   'required_bytes': 2, 'sufficient': False})
        cases = [
            ('skipped_insufficient_space', None, {'preflight': [sys.executable, '-c',
                'print(' + repr(insufficient) + ');raise SystemExit(10)']}),
            ('preflight_error', None, {'preflight': [sys.executable, '-c', 'print("bad")']}),
            ('preflight_error', None, {'preflight': [sys.executable, '-c',
                'print(\'{"timeout":true}\');raise SystemExit(1)']}),
            ('preflight_timeout', None, {'preflight': [sys.executable, '-c',
                'import time;time.sleep(60)'], 'preflight_timeout': .03}),
            ('timeout', [sys.executable, '-c', 'import time;time.sleep(60)'], {'timeout': .03}),
            ('failed', ['/nonexistent-fixture-command'], {}),
        ]
        for status, command, kwargs in cases:
            with self.subTest(status=status), tempfile.TemporaryDirectory() as td:
                root = pathlib.Path(td)
                result = self.run_fixture(root, command, **kwargs)
                self.assertEqual(result['status'], status)
                self.assertEqual(runner.read_status(root), (result, 1))
                if kwargs.get('preflight'):
                    self.assertEqual(result['attempts'], [])

    def test_recovery_failure_termination_and_unexpected_error_are_finalized(self):
        for effect, status, code in (([1], 'recovery_failed', 1),
                                     ([143], 'terminated', 143),
                                     (RuntimeError('fixture'), 'runner_error', 1),
                                     (runner.Terminated(), 'terminated', 143)):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as td:
                root = pathlib.Path(td)
                if isinstance(effect, list):
                    child = types.SimpleNamespace(wait=lambda **kw: effect[0])
                    mock = patch.object(runner.subprocess, 'Popen', return_value=child)
                else:
                    mock = patch.object(runner.subprocess, 'Popen', side_effect=effect)
                previous = signal.getsignal(signal.SIGTERM)
                with mock:
                    result = self.run_fixture(root)
                self.assertEqual(result['status'], status)
                self.assertEqual(result['exit_code'], code)
                self.assertEqual(signal.getsignal(signal.SIGTERM), previous)

    def test_monitor_rejects_missing_malformed_forged_and_stale_results(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            self.assertEqual(runner.read_status(root), ({'status': 'missing_result'}, 3))
            success = self.run_fixture(root)
            path = root / 'runner-result.json'
            for payload in ('garbage', '[]', '{}', json.dumps(dict(success, attempts=[])),
                            json.dumps(dict(success, exit_code=1)),
                            json.dumps(dict(success, finished_at='2026-01-01T00:00:00')),
                            json.dumps(dict(success, status=['success']))):
                with self.subTest(payload=payload):
                    path.write_text(payload)
                    self.assertEqual(runner.read_status(root), ({'status': 'invalid_result'}, 3))
            path.write_text(json.dumps(success))
            future = runner.now() + datetime.timedelta(hours=27)
            with patch.object(runner, 'now', return_value=future):
                self.assertEqual(runner.read_status(root)[0]['status'], 'stale_result')
                self.assertEqual(runner.read_status(root)[1], 3)
            for value in (0, -1, float('nan'), float('inf')):
                self.assertEqual(runner.read_status(root, max_age=value)[1], 3)
            self.assertEqual(runner.read_status(root, '../runner-result')[1], 3)
            self.assertEqual(runner.read_status(root, 'a' * 32)[1], 3)
            history = root / 'runner-results' / ('a' * 32 + '.json')
            history.write_text(json.dumps(success))
            self.assertEqual(runner.read_status(root, 'a' * 32)[0]['status'], 'invalid_result')

    def test_running_is_never_success_and_contention_does_not_clobber_result(self):
        import fcntl
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            result = self.run_fixture(root)
            result.update(status='running')
            runner.save_result(root, result)
            self.assertEqual(runner.read_status(root), (result, 2))
            with (root / 'runner.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                with patch.object(runner.subprocess, 'Popen', side_effect=AssertionError('must not launch')):
                    self.assertEqual(runner.work(root, [], []), 75)
            self.assertEqual(runner.read_status(root), (result, 2))

    def test_status_cli_is_read_only_and_returns_final_outcome(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            result = self.run_fixture(root)
            before = {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()}
            env = dict(os.environ, VPS_BACKUP_WORKFLOW=td, PYTHONDONTWRITEBYTECODE='1')
            cli = subprocess.run([sys.executable, str(pathlib.Path(runner.__file__)), 'status',
                                  '--invocation', result['invocation']], env=env,
                                 capture_output=True, timeout=5)
            self.assertEqual(cli.returncode, 0, cli.stderr)
            self.assertEqual(json.loads(cli.stdout), result)
            after = {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()}
            self.assertEqual(before, after)


if __name__ == '__main__':
    unittest.main()
