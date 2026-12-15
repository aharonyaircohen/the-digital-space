import ast
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parent
BACKUP_SOURCE = (HERE / 'backup.py').read_text()
TREE = ast.parse(BACKUP_SOURCE)  # Parse before any test executes a fragment.


def load_reporting_functions():
    safe = [n for n in TREE.body if isinstance(n, (ast.Import, ast.ImportFrom, ast.FunctionDef))]
    ns = {}
    exec(compile(ast.Module(body=safe, type_ignores=[]), 'backup-reporting-functions', 'exec'), ns)
    return ns


class FakeClockEvent:
    """Event.wait() advances a simulated clock instead of sleeping."""

    def __init__(self, end):
        self.now = 0
        self.end = end
        self.set_called = False

    def wait(self, timeout=None):
        self.now = min(self.now + timeout, self.end)
        return self.now >= self.end

    def set(self):
        self.set_called = True


class ReportingHelperTests(unittest.TestCase):
    def test_ast_shape_and_single_global_pinger(self):
        assignments = [n for n in TREE.body if isinstance(n, ast.Assign)
                       and any(isinstance(t, ast.Name) and t.id == '_reporting_pinger'
                               for t in n.targets)]
        self.assertEqual(len(assignments), 1)
        self.assertEqual(ast.literal_eval(assignments[0].value), None)
        names = {n.name for n in TREE.body if isinstance(n, ast.FunctionDef)}
        for name in ('_run_ping', '_ping_loop', 'start_reporting_pinger', 'stop_reporting_pinger'):
            self.assertIn(name, names)
        self.assertNotIn('PingLifecycle', BACKUP_SOURCE)
        self.assertNotIn('pipeline', BACKUP_SOURCE)

    def test_run_ping_is_bounded_and_fd_isolated(self):
        ns = load_reporting_functions()
        calls = []
        ns['sp'] = types.SimpleNamespace(
            run=lambda args, **kw: calls.append((args, kw)) or types.SimpleNamespace(returncode=0),
            DEVNULL=object(), TimeoutExpired=subprocess.TimeoutExpired)
        self.assertTrue(ns['_run_ping']('fixture-sender', 7))
        args, kw = calls[0]
        self.assertEqual(args, ['fixture-sender', '--backup-ping'])
        self.assertEqual(kw['timeout'], 7)
        self.assertIs(kw['close_fds'], True)
        for key in ('stdin', 'stdout', 'stderr'):
            self.assertIs(kw[key], ns['sp'].DEVNULL)
        self.assertNotIn('env', kw)
        ns['_run_ping']('fixture-sender')
        self.assertEqual(calls[1][1]['timeout'], 25)

    def test_nonzero_and_timeout_pings_return_false(self):
        ns = load_reporting_functions()
        ns['sp'] = types.SimpleNamespace(
            run=lambda *a, **kw: types.SimpleNamespace(returncode=1),
            DEVNULL=object(), TimeoutExpired=subprocess.TimeoutExpired)
        self.assertFalse(ns['_run_ping']('fixture-sender'))
        def timeout(*a, **kw):
            raise subprocess.TimeoutExpired(a[0], kw['timeout'])
        ns['sp'].run = timeout
        self.assertFalse(ns['_run_ping']('fixture-sender'))

    def test_helpers_do_not_load_env_or_duplicate_sender_ping(self):
        names = {'_run_ping', '_ping_loop', 'start_reporting_pinger', 'stop_reporting_pinger'}
        body = [n for n in TREE.body if isinstance(n, ast.FunctionDef) and n.name in names]
        text = ast.unparse(ast.Module(body=body, type_ignores=[]))
        self.assertNotIn('environ', text)
        self.assertNotIn('load_env', text)
        self.assertEqual(text.count('--backup-ping'), 1)
        sender = (HERE / 'hc-reporting-channel.sh').read_text()
        self.assertEqual(sender.count('ping_healthchecks()'), 1)

    def test_mocked_4200_seconds_including_delivery_time_and_transport_failure(self):
        ns = load_reporting_functions()
        clock = FakeClockEvent(4200)
        attempts = [0]
        successes = [0]
        def tick():
            attempts.append(clock.now)
            clock.now += 20  # Include the sender's maximum network request time.
            if len(attempts) == 3:
                return False
            successes.append(clock.now)
            return True
        ns['_ping_loop'](clock, interval=600, retry=60, tick=tick)
        self.assertEqual(clock.now, 4200)
        self.assertIn(1300, attempts)
        attempt_gaps = [b - a for a, b in zip(attempts, attempts[1:])]
        success_gaps = [b - a for a, b in zip(successes, successes[1:])]
        # Include the final partial interval through the end of the backup.
        success_gaps.append(4200 - successes[-1])
        self.assertLessEqual(max(attempt_gaps), 620)
        self.assertEqual(max(success_gaps), 700)
        self.assertTrue(clock.set_called is False)  # loop ended by event.wait, not by set()

    def test_real_short_thread_success_stops_cleanly(self):
        ns = load_reporting_functions()
        calls = []
        def ping(script, timeout):
            calls.append((time.monotonic(), script, timeout, ns.get('_reporting_pinger')))
            return True
        pinger = ns['start_reporting_pinger']('fixture-sender', interval=0.02,
                                              retry=0.01, timeout=0.03, ping=ping)
        try:
            self.assertIsNone(calls[0][3], 'initial ping must precede thread start')
            self.assertEqual(calls[0][1:3], ('fixture-sender', 0.03))
            time.sleep(0.12)
            self.assertGreater(len(calls), 1)
        finally:
            ns['stop_reporting_pinger']()
        self.assertFalse(pinger[1].is_alive())
        self.assertIsNone(ns.get('_reporting_pinger'))
        after = len(calls)
        time.sleep(0.06)
        self.assertEqual(len(calls), after, 'no pings after stop/join')

    def test_real_short_thread_periodic_failure_retries_then_stops(self):
        ns = load_reporting_functions()
        calls = []
        def ping(script, timeout):
            calls.append(time.monotonic())
            return len(calls) == 1
        pinger = ns['start_reporting_pinger']('fixture-sender', interval=0.02,
                                              retry=0.01, timeout=0.03, ping=ping)
        try:
            time.sleep(0.12)
            self.assertGreater(len(calls), 2)
        finally:
            ns['stop_reporting_pinger']()
        self.assertFalse(pinger[1].is_alive())
        after = len(calls)
        time.sleep(0.06)
        self.assertEqual(len(calls), after)

    def test_initial_failure_raises_before_thread_and_leaves_no_pinger(self):
        ns = load_reporting_functions()
        with self.assertRaisesRegex(RuntimeError, 'Initial healthchecks ping failed'):
            ns['start_reporting_pinger']('fixture-sender', interval=0.01, retry=0.01,
                                         timeout=0.01, ping=lambda script, timeout: False)
        self.assertIsNone(ns.get('_reporting_pinger'))


class BackupIntegrationTests(unittest.TestCase):
    def main_try(self):
        return next(n for n in TREE.body if isinstance(n, ast.Try) and n.finalbody)

    def test_start_precedes_only_the_reporting_timer_stop(self):
        loop = next(n for n in self.main_try().body
                    if isinstance(n, ast.For) and "active(kind='timer')" in ast.unparse(n))
        statements = loop.body
        stop_index = next(i for i, n in enumerate(statements)
                          if isinstance(n, ast.Expr) and "ctl(['stop',u])" in ast.unparse(n).replace(' ', ''))
        guard = statements[stop_index - 1]
        self.assertIsInstance(guard, ast.If)
        self.assertIn('start_reporting_pinger()', ast.unparse(guard))
        self.assertIn('hc-reporting-channel.timer', ast.unparse(guard.test))
        self.assertEqual(sum(isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
                             and n.func.id == 'start_reporting_pinger'
                             for n in ast.walk(loop)), 1)
        calls = []
        ns = {'active': lambda kind: ['other.timer', 'hc-reporting-channel.timer'],
              'state': {'stopped': []}, 'STATE': None, 'save': lambda *a, **kw: None,
              'start_reporting_pinger': lambda: calls.append('start'),
              '_run_ping': lambda: calls.append('post-drain-ping') or True,
              'ctl': lambda args, **kw: calls.append(('stop', args[1]))
                     or types.SimpleNamespace(returncode=0)}
        exec(compile(ast.Module(body=[loop], type_ignores=[]), 'timer-loop', 'exec'), ns)
        self.assertEqual(calls, [('stop', 'other.timer'), 'start',
                                 ('stop', 'hc-reporting-channel.timer'),
                                 ('stop', 'hc-reporting-channel.service'), 'post-drain-ping'])

    def test_recover_stops_pinger_before_restart_in_both_paths(self):
        timer = 'hc-reporting-channel.timer'
        cases = [
            {'stopped': [timer], 'original': {}},
            {'stopped': [], 'original': {'timers': [timer]}},
        ]
        for index, state_data in enumerate(cases):
            with self.subTest(path=index):
                td = tempfile.mkdtemp(prefix='hc3-recovery-')
                state = pathlib.Path(td) / 'recovery.json'
                state.write_text(json.dumps(state_data))
                active = set()
                calls = []
                def ctl(args, user=False, check=True):
                    calls.append(('ctl', args[0], args[1]))
                    if args[0] == 'start':
                        active.add(args[1])
                    rc = 0 if args[0] != 'is-active' or args[-1] in active else 3
                    return types.SimpleNamespace(returncode=rc, stdout=b'')
                ns = load_reporting_functions()
                ns.update(STATE=state, ctl=ctl,
                          stop_reporting_pinger=lambda: calls.append('stop'))
                result = ns['recover']()
                self.assertEqual(result['recovery_errors'], [])
                stops = [i for i, c in enumerate(calls) if c == 'stop']
                self.assertEqual(len(stops), 1)
                restart = next(c for c in calls[stops[0] + 1:]
                               if isinstance(c, tuple) and c[:2] == ('ctl', 'start'))
                self.assertEqual(restart[2], timer)

    def test_main_finally_stops_pinger_then_releases_lock(self):
        final = self.main_try().finalbody
        text = ast.unparse(ast.Module(body=final, type_ignores=[]))
        self.assertLess(text.index('stop_reporting_pinger()'),
                        text.index('release_packaging_lock('))
        ns = load_reporting_functions()
        events = []
        handle = object()
        ns.update(packaging_lock=handle, note=lambda _: None,
                  stop_reporting_pinger=lambda: events.append('stop'),
                  release_packaging_lock=lambda h, note: events.append(('release', h)))
        exec(compile(ast.Module(body=final, type_ignores=[]), 'finally', 'exec'), ns)
        self.assertEqual(events, ['stop', ('release', handle)])

    def test_worker_success_failure_and_runner_timeout_leave_no_pinger(self):
        import runner
        for mode, expected in [('success', 0), ('failure', 1), ('timeout', 1)]:
            with self.subTest(mode=mode):
                root = pathlib.Path(tempfile.mkdtemp(prefix='hc3-worker-'))
                fixture = root / 'worker.py'
                # This fixture executes only extracted helper/finally code. It
                # never imports the operational backup entry point or sends HTTP.
                fixture.write_text('''import pathlib,sys,time,os,ast
sys.path.insert(0,sys.argv[1])
from test_reporting_channel import load_reporting_functions, BackupIntegrationTests
root=pathlib.Path(sys.argv[2]);mode=sys.argv[3]
if mode=='recover':
 with (root/'recovered').open('a') as f:f.write('timer-restored\\n')
 sys.exit(0)
with (root/'pids').open('a') as f:f.write(str(os.getpid())+'\\n')
ns=load_reporting_functions()
def ping(*args):
 with (root/'pings').open('a') as f:f.write('ping\\n')
 return True
ns['start_reporting_pinger'](interval=0.02,retry=0.01,ping=ping)
ns.update(packaging_lock=None,note=lambda _:None,release_packaging_lock=lambda *a:None)
def recover():
 ns['stop_reporting_pinger']()
 return {}
ns['recover']=recover
try:
 time.sleep(60 if mode=='timeout' else 0.08)
 if mode=='failure':raise RuntimeError('fixture failure')
finally:
 final=BackupIntegrationTests().main_try().finalbody
 exec(compile(ast.Module(body=final,type_ignores=[]),'worker-finally','exec'),ns)
 assert ns.get('_reporting_pinger') is None
''')
                command = [sys.executable, str(fixture), str(HERE), str(root)]
                result = runner.work(root, command + [mode], command + ['recover'],
                                     timeout=0.6 if mode=='timeout' else 3, recovery_timeout=3)
                self.assertEqual(result, expected)
                self.assertTrue((root / 'recovered').exists())
                pids = (root / 'pids').read_text().splitlines()
                self.assertEqual(len(pids), 1 if mode == 'success' else 2)
                for pid in pids:
                    self.assertFalse(pathlib.Path('/proc', pid).exists())
                after = (root / 'pings').read_bytes()
                time.sleep(0.06)
                self.assertEqual((root / 'pings').read_bytes(), after)
                if mode == 'timeout':
                    result = json.loads((root / 'runner-result.json').read_text())
                    self.assertEqual(result['status'], 'timeout')

    def test_recovery_exception_still_joins_pinger_in_actual_finally(self):
        ns = load_reporting_functions()
        pinger = ns['start_reporting_pinger'](interval=0.01, ping=lambda *a: True)
        state = types.SimpleNamespace(exists=lambda: True,
                                      read_text=lambda: json.dumps({'stopped': ['a.service']}))
        def fail(*args, **kwargs):
            raise RuntimeError('fixture recovery failure')
        released = []
        ns.update(STATE=state, ctl=fail, packaging_lock=None, note=None,
                  release_packaging_lock=lambda *a: released.append(True))
        with self.assertRaisesRegex(RuntimeError, 'fixture recovery failure'):
            try:
                ns['recover']()
            finally:
                exec(compile(ast.Module(body=self.main_try().finalbody, type_ignores=[]),
                             'recovery-finally', 'exec'), ns)
        self.assertFalse(pinger[1].is_alive())
        self.assertEqual(released, [True])

    def test_pings_continue_after_early_recovery_through_packaging_and_failure_cleanup(self):
        # Both operational early recovery paths must opt into deferral. Calling
        # the helper correctly only in a fixture would miss this regression.
        early = self.main_try().body + self.main_try().handlers
        calls = [node for statement in early for node in ast.walk(statement)
                 if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
                 and node.func.id == 'recover']
        self.assertEqual(len(calls), 2)
        observed = []
        ns = {'_reporting_pinger': object(), 'recover': lambda **kw:observed.append(kw)}
        for call in calls:
            eval(compile(ast.Expression(body=call), 'early-recover', 'eval'),ns)
        self.assertEqual(observed, [{'defer_reporting':True}]*2)
        for outcome in ('success', 'packaging failure'):
            with self.subTest(outcome=outcome):
                ns = load_reporting_functions()
                timer = 'hc-reporting-channel.timer'
                state = {'stopped': [timer, 'other.service'],
                         'original': {'system': ['hc-reporting-channel.service']}}
                events, delivered, active = [], [0], set()
                clock = FakeClockEvent(4200)
                class Thread:
                    def join(self):events.append('joined')
                ns['_reporting_pinger'] = (clock, Thread())
                def ctl(args, **kw):
                    if args[0] == 'start':
                        events.append(args[1]);active.add(args[1])
                    return types.SimpleNamespace(returncode=0 if args[0]!='is-active'
                                                 or args[-1] in active else 3)
                def save(path, data):
                    state.update(data)
                ns.update(STATE=types.SimpleNamespace(exists=lambda:True,
                          read_text=lambda:json.dumps(state)), ctl=ctl, save=save,
                          packaging_lock=None,note=None,
                          release_packaging_lock=lambda *a:events.append('released'))
                def tick():
                    if clock.now == 1800:
                        ns['recover'](defer_reporting=True)
                        self.assertFalse(state['recovery_complete'])
                        self.assertEqual(events, ['other.service'])
                        self.assertIsNotNone(ns.get('_reporting_pinger'))
                        # Exercise the separate original-state restoration and
                        # verification block too: it must neither restart the
                        # sender nor reject the intentionally inactive timer.
                        body = self.main_try().body
                        start = next(i for i,n in enumerate(body) if isinstance(n,ast.Assign)
                                     and any(isinstance(t,ast.Name) and t.id=='orig' for t in n.targets))
                        end = next(i for i,n in enumerate(body[start:],start)
                                   if isinstance(n,ast.Expr) and isinstance(n.value,ast.Call)
                                   and isinstance(n.value.func,ast.Name) and n.value.func.id=='note')
                        original = {'system':['hc-reporting-channel.service','other.service'],
                                    'user':[],'timers':[timer]}
                        class Meta:
                            def __truediv__(self,key):
                                return types.SimpleNamespace(read_text=lambda:json.dumps(original))
                        ns.update(meta=Meta(),active=lambda *a,**kw:list(active),running=[],
                                  run=lambda *a,**kw:types.SimpleNamespace(stdout=b''),note=lambda _:None)
                        exec(compile(ast.Module(body=body[start:end+1],type_ignores=[]),
                                     'original-state-verification','exec'),ns)
                        self.assertEqual(events, ['other.service'])
                        self.assertEqual(original['timers'],[timer])
                    delivered.append(clock.now)
                    return True
                # Another 40 minutes elapse after service restoration. This is
                # the final archive or failure cleanup phase, still covered.
                ns['_ping_loop'](clock, tick=tick)
                self.assertIn(3600, delivered)
                self.assertLessEqual(max(b-a for a,b in zip(delivered,delivered[1:]+[4200])),600)
                if outcome == 'packaging failure':
                    ns['recover'](defer_reporting=True)
                    self.assertNotIn(timer, events)
                exec(compile(ast.Module(body=self.main_try().finalbody,type_ignores=[]),
                             'worker-finally','exec'),ns)
                self.assertLess(events.index('joined'),events.index(timer))
                self.assertEqual(events[-1], 'released')
                self.assertIsNone(ns.get('_reporting_pinger'))
                self.assertTrue(state['recovery_complete'])


class SenderModeTests(unittest.TestCase):
    def run_sender(self, args, valid_url=True):
        # Retain this run's fixtures for inspection; never source the live env.
        td = tempfile.mkdtemp(prefix='hc3-sender-')
        root = pathlib.Path(td)
        bindir = root / 'bin'
        bindir.mkdir()
        hc_env = root / 'hc.env'
        url = 'https://example.invalid/fixture' if valid_url else 'http://example.invalid/fixture'
        hc_env.write_text('HC_PING_URL_REPORTING_CHANNEL=' + url + '\n')
        portal_env = root / 'portal.env'
        portal_env.write_text("HEALTH_TOKEN=" + 'x' * 32 + "\nprintf p >> '%s'\n" % (root / 'portal-loaded'))
        curl_called = root / 'curl-called'
        curl_data = root / 'curl-data'
        curl_fail = root / 'curl-fail'
        codex_called = root / 'codex-called'
        curl = bindir / 'curl'
        curl.write_text("""#!/bin/bash
printf c >> '%s'
case " $* " in
  *deep*) printf '%%s\\n200' '{"status":"ok","lastRun":{"status":"ok","stale":false}}' ;;
  *--data-raw*) printf d >> '%s' ;;
esac
case " $* " in */fail*) printf f >> '%s' ;; esac
exit 0
""" % (curl_called, curl_data, curl_fail))
        curl.chmod(0o700)
        codex = bindir / 'codex'
        codex.write_text("#!/bin/bash\nprintf c >> '%s'\nexit 0\n" % codex_called)
        codex.chmod(0o700)
        script = (HERE / 'hc-reporting-channel.sh').read_text()
        script = script.replace('HC_ENV=/srv/ops/secrets/healthchecks.env',
                                'HC_ENV=' + repr(str(hc_env)))
        script = script.replace('PORTAL_ENV=/srv/ops/secrets/portal-prod-health.env',
                                'PORTAL_ENV=' + repr(str(portal_env)))
        script = re.sub(r"^DEEP_URL=.*$", "DEEP_URL='https://example.invalid/deep'",
                        script, count=1, flags=re.M)
        script = re.sub(r"^PATH=.*$", "PATH=" + repr(str(bindir) + ':/usr/bin:/bin'),
                        script, count=1, flags=re.M)
        copied = root / 'sender.sh'
        copied.write_text(script)
        copied.chmod(0o700)
        result = subprocess.run([str(copied), *args], env={'PATH': str(bindir) + ':/usr/bin:/bin'},
                                capture_output=True, text=True, timeout=10)
        return result, root

    def test_backup_ping_bypasses_portal_codex_and_deep_validation(self):
        result, root = self.run_sender(['--backup-ping'])
        self.assertEqual(result.returncode, 0, 'sender refused fixture ping')
        self.assertEqual((root / 'curl-called').read_bytes(), b'c')
        self.assertFalse((root / 'portal-loaded').exists())
        self.assertFalse((root / 'codex-called').exists())
        self.assertFalse((root / 'curl-data').exists())
        self.assertFalse((root / 'curl-fail').exists())

    def test_normal_mode_still_loads_portal_and_checks_codex_and_deep(self):
        result, root = self.run_sender([])
        self.assertEqual(result.returncode, 0, 'normal sender mode changed')
        self.assertTrue((root / 'portal-loaded').exists())
        self.assertTrue((root / 'codex-called').exists())
        self.assertEqual((root / 'curl-called').read_bytes(), b'cc')
        self.assertFalse((root / 'curl-data').exists())
        self.assertFalse((root / 'curl-fail').exists())

    def test_backup_ping_uses_existing_url_validation(self):
        result, root = self.run_sender(['--backup-ping'], valid_url=False)
        self.assertEqual(result.returncode, 1)
        self.assertFalse((root / 'curl-called').exists())
        self.assertFalse((root / 'portal-loaded').exists())

    def test_unknown_arguments_are_rejected(self):
        result, root = self.run_sender(['--ok'])
        self.assertEqual(result.returncode, 1)
        self.assertFalse((root / 'curl-called').exists())

    def test_backup_branch_precedes_portal_and_uses_shared_ping(self):
        sender = (HERE / 'hc-reporting-channel.sh').read_text()
        self.assertIn('$#', sender)
        self.assertIn("--backup-ping'", sender)
        branch = sender.index('backup_quiescence')
        portal = sender.index('load_env "$PORTAL_ENV"')
        self.assertLess(branch, portal)
        self.assertIn('require_reporting_url', sender[:branch])


if __name__ == '__main__':
    unittest.main()
