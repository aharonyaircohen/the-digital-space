import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
import runner

class RunnerTests(unittest.TestCase):
    def test_default_attempt_timeout_is_one_hour(self):
        import inspect
        import runner
        default = inspect.signature(runner.work).parameters['timeout'].default
        self.assertEqual(default, 3600)

    def test_exactly_two_failed_attempts_with_recovery(self):
        spec = importlib.util.spec_from_file_location('backup_runner', HERE / 'runner.py')
        self.assertTrue(spec.origin and pathlib.Path(spec.origin).exists(), 'independent runner is missing')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            fixture = root / 'fixture.py'
            events = root / 'events'
            fixture.write_text('import pathlib,sys\np=pathlib.Path(sys.argv[1])\nwith p.open("a") as f:f.write(sys.argv[2]+"\\n")\nsys.exit(1 if sys.argv[2]=="backup" else 0)\n')
            code = module.work(root, [sys.executable, str(fixture), str(events), 'backup'],
                               [sys.executable, str(fixture), str(events), 'recover'], timeout=2)
            self.assertEqual(code, 1)
            self.assertEqual(events.read_text().splitlines(), ['recover','backup','recover','backup','recover'])

    def test_success_stops_after_first_attempt(self):
        import runner
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);events=root/'events';fixture=root/'fixture.py'
            fixture.write_text('import pathlib,sys\nwith pathlib.Path(sys.argv[1]).open("a") as f:f.write(sys.argv[2]+"\\n")\n')
            self.assertEqual(runner.work(root,[sys.executable,str(fixture),str(events),'backup'],[sys.executable,str(fixture),str(events),'recover'],timeout=2),0)
            self.assertEqual(events.read_text().splitlines(),['recover','backup','recover'])

    def test_timeout_recovers_each_attempt_and_preserves_existing_file(self):
        import runner
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);events=root/'events';fixture=root/'fixture.py'
            old=root/'verified.tar';old.write_bytes(b'previous verified archive')
            fixture.write_text('import pathlib,sys,time\nwith pathlib.Path(sys.argv[1]).open("a") as f:f.write(sys.argv[2]+"\\n")\nif sys.argv[2]=="backup":time.sleep(60)\n')
            self.assertEqual(runner.work(root,[sys.executable,str(fixture),str(events),'backup'],[sys.executable,str(fixture),str(events),'recover'],timeout=0.1),1)
            self.assertEqual(events.read_text().splitlines(),['recover','backup','recover','backup','recover'])
            self.assertEqual(old.read_bytes(),b'previous verified archive')

    def test_failed_recovery_prevents_backup(self):
        import runner
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)
            self.assertEqual(runner.work(root,[sys.executable,'-c','raise AssertionError("must not run")'],[sys.executable,'-c','import sys;sys.exit(1)'],timeout=2),1)
            import json
            self.assertEqual(json.loads((root/'runner-result.json').read_text())['attempts'],[])

    def test_overlap_lock_prevents_commands(self):
        import fcntl
        import runner
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)
            with (root/'runner.lock').open('a') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                self.assertEqual(runner.work(root,['/does/not/exist'],['/does/not/exist']),75)
            self.assertFalse((root/'runner-result.json').exists())

    def test_launcher_is_detached_with_recovery_and_no_restart(self):
        import runner
        from unittest.mock import patch
        with patch.object(runner.subprocess,'run',return_value=type('Result',(),{'returncode':0})()) as run:
            self.assertEqual(runner.launch(),0)
        argv=run.call_args.args[0]
        self.assertNotIn('--wait',argv)
        self.assertIn('--property=Restart=no',argv)
        self.assertIn('--property=KillMode=control-group',argv)
        self.assertIn('--property=ExecStopPost=/usr/bin/python3 /srv/vps-backups/workflow/backup.py recover',argv)
        self.assertEqual(argv[-1],'work')

    def test_recovery_timeout_kills_its_descendants(self):
        import runner
        import time
        import signal
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td);pidfile=root/'child.pid';marker=root/'orphan';fixture=root/'fixture.py'
            child='import time,pathlib;time.sleep(0.3);pathlib.Path('+repr(str(marker))+').write_text("orphan");time.sleep(60)'
            fixture.write_text('import subprocess,sys,pathlib,time\np=subprocess.Popen([sys.executable,"-c",'+repr(child)+'])\npathlib.Path('+repr(str(pidfile))+').write_text(str(p.pid))\ntime.sleep(60)\n')
            try:
                self.assertEqual(runner.work(root,['/does/not/exist'],[sys.executable,str(fixture)],recovery_timeout=0.1),1)
                time.sleep(0.4)
                self.assertFalse(marker.exists(),'timed-out recovery left a live descendant')
            finally:
                if pidfile.exists():
                    try:os.kill(int(pidfile.read_text()),signal.SIGKILL)
                    except ProcessLookupError:pass

class TerminationTests(unittest.TestCase):
    def test_termination_recovers_without_retry(self):
        import signal
        import time
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            fixture = root / 'fixture.py'
            events = root / 'events'
            fixture.write_text('import pathlib,sys,time\np=pathlib.Path(sys.argv[1])\nwith p.open("a") as f:f.write(sys.argv[2]+"\\n")\nif sys.argv[2]=="backup":time.sleep(60)\n')
            code = ('import sys,pathlib;sys.path.insert(0,' + repr(str(HERE)) + ');import runner;'
                    'sys.exit(runner.work(pathlib.Path(' + repr(td) + '),'
                    + repr([sys.executable, str(fixture), str(events), 'backup']) + ','
                    + repr([sys.executable, str(fixture), str(events), 'recover']) + ',timeout=30))')
            proc = subprocess.Popen([sys.executable, '-c', code])
            try:
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    if events.exists() and 'backup' in events.read_text():break
                    time.sleep(0.02)
                self.assertTrue(events.exists() and 'backup' in events.read_text())
                proc.send_signal(signal.SIGTERM)
                proc.wait(timeout=5)
                self.assertEqual(events.read_text().splitlines(), ['recover','backup','recover'])
                self.assertEqual(proc.returncode, 143)
            finally:
                if proc.poll() is None:proc.kill();proc.wait()

class SpacePreflightTests(unittest.TestCase):
    def test_preflight_short_skips_backup_and_records_status(self):
        import json
        import runner
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            events = root / 'events'
            stage_marker = root / 'stage-created'
            fixture = root / 'fake_backup.py'
            fixture.write_text(
                'import json,os,pathlib,sys\n'
                'p=pathlib.Path(sys.argv[2])\n'
                'mode=sys.argv[3] if len(sys.argv)>3 else ""\n'
                'if mode=="space-preflight":\n'
                ' print(json.dumps({"free_bytes":100,"occupied_disk_bytes":200,"required_bytes":200,"sufficient":False}))\n'
                ' sys.exit(10)\n'
                'if mode=="recover":\n'
                ' with p.open("a") as f:f.write("recover\\n")\n'
                ' sys.exit(0)\n'
                'with p.open("a") as f:f.write("backup\\n")\n'
                'pathlib.Path(sys.argv[1]).write_text("staged")\n'
                'sys.exit(0)\n'
            )
            cmd = [sys.executable, str(fixture), str(stage_marker), str(events)]
            code = runner.work(root, cmd, cmd + ['recover'], timeout=2, preflight=cmd + ['space-preflight'])
            self.assertEqual(code, 1)
            result = json.loads((root / 'runner-result.json').read_text())
            self.assertEqual(result['status'], 'skipped_insufficient_space')
            self.assertEqual(result['attempts'], [])
            self.assertEqual(events.read_text().splitlines(), ['recover'])
            self.assertFalse(stage_marker.exists())
            preflight = json.loads((root / 'space-preflight.json').read_text())
            self.assertFalse(preflight['sufficient'])
            self.assertEqual(preflight['free_bytes'], 100)
            self.assertEqual(preflight['required_bytes'], 200)
            self.assertIn('insufficient', preflight.get('alert',''))

    def test_preflight_error_skips_backup_and_records_status(self):
        import json
        import runner
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            events = root / 'events'
            stage_marker = root / 'stage-created'
            fixture = root / 'fake_backup.py'
            fixture.write_text(
                'import json,os,pathlib,sys\n'
                'p=pathlib.Path(sys.argv[2])\n'
                'mode=sys.argv[3] if len(sys.argv)>3 else ""\n'
                'if mode=="space-preflight":\n'
                ' print(json.dumps({"error":"boom","sufficient":False}))\n'
                ' sys.exit(1)\n'
                'if mode=="recover":\n'
                ' with p.open("a") as f:f.write("recover\\n")\n'
                ' sys.exit(0)\n'
                'with p.open("a") as f:f.write("backup\\n")\n'
                'pathlib.Path(sys.argv[1]).write_text("staged")\n'
                'sys.exit(0)\n'
            )
            cmd = [sys.executable, str(fixture), str(stage_marker), str(events)]
            code = runner.work(root, cmd, cmd + ['recover'], timeout=2, preflight=cmd + ['space-preflight'])
            self.assertEqual(code, 1)
            result = json.loads((root / 'runner-result.json').read_text())
            self.assertEqual(result['status'], 'preflight_error')
            self.assertEqual(result['attempts'], [])
            self.assertEqual(events.read_text().splitlines(), ['recover'])
            self.assertFalse(stage_marker.exists())
            preflight = json.loads((root / 'space-preflight.json').read_text())
            self.assertEqual(preflight.get('error'), 'boom')
            self.assertIn('error', preflight.get('alert',''))

    def test_preflight_sufficient_allows_backup_attempts(self):
        import json
        import runner
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            events = root / 'events'
            stage_marker = root / 'stage-created'
            fixture = root / 'fake_backup.py'
            fixture.write_text(
                'import json,os,pathlib,sys\n'
                'p=pathlib.Path(sys.argv[2])\n'
                'mode=sys.argv[3] if len(sys.argv)>3 else ""\n'
                'if mode=="space-preflight":\n'
                ' print(json.dumps({"free_bytes":300,"occupied_disk_bytes":200,"required_bytes":200,"sufficient":True}))\n'
                ' sys.exit(0)\n'
                'if mode=="recover":\n'
                ' with p.open("a") as f:f.write("recover\\n")\n'
                ' sys.exit(0)\n'
                'with p.open("a") as f:f.write("backup\\n")\n'
                'pathlib.Path(sys.argv[1]).write_text("staged")\n'
                'sys.exit(0)\n'
            )
            cmd = [sys.executable, str(fixture), str(stage_marker), str(events)]
            code = runner.work(root, cmd, cmd + ['recover'], timeout=2, preflight=cmd + ['space-preflight'])
            self.assertEqual(code, 0)
            result = json.loads((root / 'runner-result.json').read_text())
            self.assertEqual(result['status'], 'success')
            self.assertEqual(len(result['attempts']), 1)
            self.assertEqual(events.read_text().splitlines(), ['recover','backup','recover'])
            self.assertTrue(stage_marker.exists())
            preflight = json.loads((root / 'space-preflight.json').read_text())
            self.assertTrue(preflight['sufficient'])

class PreflightRobustnessTests(unittest.TestCase):
    def run_case(self,preflight,expected_status='preflight_error',**kw):
        import json,runner
        root=pathlib.Path(tempfile.mkdtemp())
        code=runner.work(root,[sys.executable,'-c','raise AssertionError("backup must not run")'],
                         [sys.executable,'-c','pass'],preflight=preflight,**kw)
        self.assertEqual(code,1)
        result=json.loads((root/'runner-result.json').read_text())
        self.assertEqual(result['status'],expected_status)
        self.assertEqual(result['attempts'],[])
        self.assertIn('error',json.loads((root/'space-preflight.json').read_text())['alert'])
        return result

    def test_invalid_and_missing_outputs_fail_closed(self):
        for output in ('', '[]', '{}', 'garbage', '{"sufficient":false}',
                       '{"free_bytes":100,"occupied_disk_bytes":200,"required_bytes":200,"sufficient":false}'):
            with self.subTest(output=output):
                self.run_case([sys.executable,'-c','print('+repr(output)+')'])

    def test_launch_error_is_recorded(self):
        self.run_case(['/does/not/exist'])

    def test_preflight_timeout_kills_descendants_and_skips_backup(self):
        import time
        root=pathlib.Path(tempfile.mkdtemp());marker=root/'orphan'
        child='import time,pathlib;time.sleep(.4);pathlib.Path('+repr(str(marker))+').write_text("bad")'
        parent='import subprocess,sys,time;subprocess.Popen([sys.executable,"-c",'+repr(child)+']);time.sleep(60)'
        self.run_case([sys.executable,'-c',parent],expected_status='preflight_timeout',preflight_timeout=.1)
        time.sleep(.5)
        self.assertFalse(marker.exists())

    def test_production_command_automatically_runs_preflight(self):
        import json,runner
        root=pathlib.Path(tempfile.mkdtemp());fixture=root/'backup.py'
        fixture.write_text('import sys,json\nif sys.argv[1:] == ["recover"]:sys.exit(0)\nif sys.argv[1:] == ["space-preflight"]:\n print(json.dumps({"free_bytes":1,"occupied_disk_bytes":2,"required_bytes":2,"sufficient":False}));sys.exit(10)\nraise AssertionError("must skip backup")\n')
        cmd=[sys.executable,str(fixture)]
        self.assertEqual(runner.work(root,cmd,cmd+['recover']),1)
        self.assertEqual(json.loads((root/'runner-result.json').read_text())['status'],'skipped_insufficient_space')

    def test_preflight_preserves_full_attempt_timeout(self):
        import inspect, json, runner
        from unittest.mock import patch
        self.assertEqual(inspect.signature(runner.work).parameters['preflight_timeout'].default, 600)
        payload = json.dumps({'free_bytes':200, 'occupied_disk_bytes':100,
                              'required_bytes':100, 'sufficient':True}).encode()
        for passed_timeout in (None, 1234):
            with self.subTest(timeout=passed_timeout):
                root = pathlib.Path(tempfile.mkdtemp())
                waits = []; communications = []
                class Child:
                    returncode = 0
                    def wait(self, timeout=None):
                        waits.append(timeout)
                        return 0
                    def communicate(self, timeout=None):
                        communications.append(timeout)
                        return payload, None
                kwargs = {} if passed_timeout is None else {'timeout':passed_timeout}
                # Simulate 180s recovery plus 600s preflight. Elapsed time must
                # never reduce the per-attempt timeout.
                with patch.object(runner.subprocess, 'Popen', side_effect=lambda *a, **kw: Child()), \
                     patch('time.monotonic', side_effect=[0, 780]):
                    self.assertEqual(runner.work(root, ['fixture'], ['recovery'],
                                                 preflight=['preflight'], **kwargs), 0)
                self.assertEqual(communications, [600])
                self.assertEqual(waits, [180, 3600 if passed_timeout is None else passed_timeout, 180])

    def test_preflight_preserves_base_retry_policy_after_long_elapsed_time(self):
        import json, runner
        from unittest.mock import patch
        payload = json.dumps({'free_bytes':200, 'occupied_disk_bytes':100,
                              'required_bytes':100, 'sufficient':True}).encode()
        # Base retries a failed attempt only when recovery succeeds, stops on
        # success/recovery failure, and returns 143 without retry on termination.
        cases = [([1, 0], [0, 0, 0], 0), ([1, 1], [0, 0, 0], 1),
                 ([0], [0, 0], 0), ([1], [0, 1], 1), ([143], [0, 0], 143)]
        for attempts, recoveries, expected in cases:
            with self.subTest(attempts=attempts, recoveries=recoveries):
                root = pathlib.Path(tempfile.mkdtemp())
                events = []; waits = []; communications = []
                attempt_codes = iter(attempts); recovery_codes = iter(recoveries)
                class Child:
                    def __init__(self, mode, code):
                        self.mode = mode
                        self.returncode = code
                    def wait(self, timeout=None):
                        waits.append((self.mode, timeout))
                        return self.returncode
                    def communicate(self, timeout=None):
                        communications.append(timeout)
                        return payload, None
                def popen(command, **kwargs):
                    mode = command[0]
                    events.append(mode)
                    return Child(mode, next(attempt_codes) if mode == 'fixture' else
                                 next(recovery_codes) if mode == 'recovery' else 0)
                # Any old invocation deadline has expired by the retry decision.
                with patch.object(runner.subprocess, 'Popen', side_effect=popen), \
                     patch('time.monotonic', side_effect=[0, 780, 5000, 6000, 9000]):
                    self.assertEqual(runner.work(root, ['fixture'], ['recovery'],
                                                 preflight=['preflight']), expected)
                self.assertEqual(events, ['recovery', 'preflight'] +
                                 ['fixture', 'recovery'] * len(attempts))
                self.assertEqual(communications, [600])
                self.assertEqual(waits, [('recovery', 180)] +
                                 [('fixture', 3600), ('recovery', 180)] * len(attempts))
                result = json.loads((root / 'runner-result.json').read_text())
                self.assertEqual([a['returncode'] for a in result['attempts']], attempts)

class SpaceFormulaValidationTests(unittest.TestCase):
    GIB = 10 * 1024 ** 3

    def run_preflight(self, payload, returncode):
        code = 'import json,sys;print(json.dumps(' + repr(payload) + '));sys.exit(' + str(returncode) + ')'
        root = pathlib.Path(tempfile.mkdtemp())
        events = root / 'events'
        fixture = root / 'fake_backup.py'
        fixture.write_text(
            'import pathlib,sys\n'
            'p=pathlib.Path(sys.argv[2])\n'
            'mode=sys.argv[3] if len(sys.argv)>3 else ""\n'
            'if mode=="recover":\n'
            ' with p.open("a") as f:f.write("recover\\n")\n'
            ' sys.exit(0)\n'
            'with p.open("a") as f:f.write("backup\\n")\n'
            'pathlib.Path(sys.argv[1]).write_text("staged")\n'
        )
        cmd = [sys.executable, str(fixture), str(root / 'stage-created'), str(events)]
        code_runner = runner.work(root, cmd, cmd + ['recover'], timeout=2,
                                  preflight=[sys.executable, '-c', code])
        result = json.loads((root / 'runner-result.json').read_text())
        saved = json.loads((root / 'space-preflight.json').read_text()) if (root / 'space-preflight.json').exists() else {}
        return code_runner, result, saved

    def test_newest_sidecar_formula_is_accepted_and_extra_fields_preserved(self):
        last = 37_014_016_000
        payload = {'free_bytes': 90_000_000_000, 'occupied_disk_bytes': 5_000_000_000,
                   'required_bytes': 2 * last + self.GIB, 'sufficient': True,
                   'basis': 'newest-sidecar', 'last_tar_name': 'vps-full-20261208T161328Z.tar',
                   'last_tar_bytes': last, 'estimated_peak': 2 * last, 'headroom': self.GIB,
                   'extra_fixture_field': 'preserved'}
        code, result, saved = self.run_preflight(payload, 0)
        self.assertEqual(code, 0)
        self.assertEqual(result['status'], 'success')
        self.assertEqual(saved['extra_fixture_field'], 'preserved')
        self.assertEqual(saved['basis'], 'newest-sidecar')

    def test_insufficient_formula_keeps_rc10_semantics(self):
        last = 37_014_016_000
        payload = {'free_bytes': 54_000_000_000, 'occupied_disk_bytes': 5_000_000_000,
                   'required_bytes': 2 * last + self.GIB, 'sufficient': False,
                   'basis': 'newest-sidecar', 'last_tar_bytes': last,
                   'estimated_peak': 2 * last, 'headroom': self.GIB}
        code, result, saved = self.run_preflight(payload, 10)
        self.assertEqual(code, 1)
        self.assertEqual(result['status'], 'skipped_insufficient_space')
        self.assertEqual(saved['returncode'], 10)
        self.assertIn('insufficient', saved['alert'])

    def test_inconsistent_formula_and_fallback_are_rejected(self):
        last = 37_014_016_000
        good = {'free_bytes': 90_000_000_000, 'occupied_disk_bytes': 5_000_000_000,
                'required_bytes': 2 * last + self.GIB, 'sufficient': True,
                'basis': 'newest-sidecar', 'last_tar_bytes': last,
                'estimated_peak': 2 * last, 'headroom': self.GIB}
        for mutation in [
            dict(good, required_bytes=good['occupied_disk_bytes']),
            dict(good, estimated_peak=last),
            dict(good, headroom=1),
            dict(good, last_tar_bytes=True),
            dict(good, basis='unknown'),
            dict(good, basis='occupied-fallback'),
            dict(good, sufficient=False),
        ]:
            with self.subTest(mutation=mutation):
                code, result, _ = self.run_preflight(mutation, 0)
                self.assertEqual(code, 1)
                self.assertEqual(result['status'], 'preflight_error')

    def test_validate_space_payload_rejects_noninteger_and_bool_counts(self):
        for key in ('free_bytes', 'occupied_disk_bytes', 'required_bytes'):
            payload = {'free_bytes': 200, 'occupied_disk_bytes': 100, 'required_bytes': 100,
                       'sufficient': True}
            payload[key] = True if key != 'free_bytes' else '200'
            with self.subTest(key=key):
                with self.assertRaises(ValueError):
                    runner.validate_space_payload(payload, 0)


if __name__ == '__main__':
    unittest.main()
