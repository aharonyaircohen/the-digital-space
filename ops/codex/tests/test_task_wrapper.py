#!/usr/bin/env python3
"""Offline stdlib regressions for the reusable task wrapper helpers (KOD-148).

Fixtures stay under the job TMPDIR and are retained for evidence. No model,
network, mail, installed tool, production path or pre-existing TMPDIR is used
or removed. Secrets below are synthetic fixtures, never real credentials.

Set TASK_WRAPPER_SOURCE / TASK_WRAPPER_SHELL to validate an installed helper;
otherwise the repository sources are used.
"""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import subprocess
import signal
import sys
import tempfile
import time
import unittest

SOURCES = Path(__file__).resolve().parents[1]
WRAPPER = Path(os.environ.get('TASK_WRAPPER_SOURCE') or
               (SOURCES / 'task-wrapper.py')).resolve()
SHELL = Path(os.environ.get('TASK_WRAPPER_SHELL') or
             (SOURCES / 'task-wrapper.sh')).resolve()
TMPDIR = os.environ.get('TMPDIR') or tempfile.gettempdir()
CAPACITY_EVENT = json.dumps({'type': 'turn.failed', 'error': {'message': 'Selected model is at capacity'}}) + '\n'

spec = importlib.util.spec_from_file_location('task_wrapper_under_test', WRAPPER)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


class WrapperTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='kod-task-wrapper-', dir=TMPDIR))
        keys = ('PATH', 'LANG', 'LC_ALL', 'TMPDIR')
        self.env = {k: os.environ[k] for k in keys if k in os.environ}
        self.env.update(HOME=str(self.tmp), TMPDIR=str(TMPDIR),
                        GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
                        GIT_AUTHOR_NAME='Fixture', GIT_AUTHOR_EMAIL='fixture@example.invalid',
                        GIT_COMMITTER_NAME='Fixture',
                        GIT_COMMITTER_EMAIL='fixture@example.invalid',
                        PYTHONDONTWRITEBYTECODE='1')

    def cli(self, *args, env=None):
        return subprocess.run([sys.executable, str(WRAPPER), *args],
                              env=env or self.env, text=True,
                              capture_output=True, timeout=30)

    def git(self, repo, *args, env=None):
        return subprocess.run(['git', '-C', str(repo), *args],
                              env=env or self.env, text=True,
                              capture_output=True, check=True,
                              timeout=30).stdout.strip()

    def git_config(self, repo, key):
        return subprocess.run(['git', '-C', str(repo), 'config', '--local',
                               '--get-all', key], env=self.env, text=True,
                              capture_output=True, check=True,
                              timeout=30).stdout.splitlines()

    def live_processes(self, marker):
        found = []
        for entry in Path('/proc').iterdir():
            if not entry.name.isdigit():
                continue
            try:
                cmdline = (entry / 'cmdline').read_bytes()
                state = (entry / 'stat').read_text().rsplit(')', 1)[1].split()[0]
            except (OSError, ValueError, IndexError):
                continue
            if marker.encode() in cmdline and state != 'Z':
                found.append(entry.name)
        return found

    # ---------------------------------------------------------------- literal

    def test_artifact_literal_casefolds_both_text_and_expected(self):
        result = self.cli('validate-literal', '--text', 'Artifact label: Straße',
                          '--expected', 'STRASSE', '--mode', 'artifact')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(json.loads(result.stdout)['ok'])
        # Both sides fold: folded expected against original text also matches.
        self.assertTrue(mod.validate_literal('artifact LABEL', 'ARTIFACT label',
                                             artifact=True))
        self.assertFalse(mod.validate_literal('STRASSE', 'Straße', artifact=False))

    def test_exact_mode_preserves_refs_sha_markers_and_models(self):
        for text, expected in (
            ('refs/heads/develop', 'refs/heads/Develop'),
            ('abcdef0123456789abcdef0123456789abcdef01',
             'ABCDEF0123456789abcdef0123456789abcdef01'),
            ('phase-done: build', 'phase-done: BUILD'),
            ('opencode/big-pickle', 'OpenCode/Big-Pickle'),
        ):
            with self.subTest(expected=expected):
                result = self.cli('validate-literal', '--text', text,
                                  '--expected', expected, '--mode', 'exact')
                self.assertEqual(result.returncode, 1, result.stdout)
                self.assertFalse(json.loads(result.stdout)['ok'])
        self.assertTrue(mod.validate_literal('opencode/big-pickle',
                                             'opencode/big-pickle', artifact=False))

    # -------------------------------------------------------------- handoff

    def make_remote(self):
        remote = self.tmp / 'remote.git'
        self.git(self.tmp, 'init', '--bare', '-q', '-b', 'develop', str(remote))
        seed = self.tmp / 'seed'
        seed.mkdir()
        self.git(seed, 'init', '-q', '-b', 'develop')
        (seed / 'base.txt').write_text('base\n')
        self.git(seed, 'add', '.')
        self.git(seed, 'commit', '-qm', 'base')
        self.git(seed, 'remote', 'add', 'origin', str(remote))
        self.git(seed, 'push', '-q', 'origin', 'develop')
        self.git(seed, 'checkout', '-qb', 'kody/feature')
        (seed / 'feature.txt').write_text('feature\n')
        self.git(seed, 'add', '.')
        self.git(seed, 'commit', '-qm', 'feature')
        self.git(seed, 'push', '-q', 'origin', 'kody/feature')
        return remote, self.git(seed, 'rev-parse', 'HEAD')

    def make_clone(self, remote):
        clone = self.tmp / ('clone-' + str(len(list(self.tmp.glob('clone-*')))))
        self.git(self.tmp, 'clone', '-q', '--single-branch', '--branch',
                 'develop', str(remote), str(clone))
        return clone

    def test_handoff_checkout_single_branch_clone_configures_real_upstream(self):
        remote, sha = self.make_remote()
        clone = self.make_clone(remote)
        develop_spec = '+refs/heads/develop:refs/remotes/origin/develop'
        self.assertIn(develop_spec, self.git_config(clone, 'remote.origin.fetch'))
        result = self.cli('handoff-checkout', '--repo', str(clone),
                          '--branch', 'kody/feature', '--sha', sha)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('checked-out kody/feature ' + sha, result.stdout)
        self.assertEqual(self.git(clone, 'rev-parse', 'HEAD'), sha)
        self.assertEqual(self.git(clone, 'symbolic-ref', '--short', 'HEAD'),
                         'kody/feature')
        self.assertEqual(self.git(clone, 'config', '--local',
                                  'branch.kody/feature.remote'), 'origin')
        self.assertEqual(self.git(clone, 'config', '--local',
                                  'branch.kody/feature.merge'),
                         'refs/heads/kody/feature')
        # The real upstream must resolve, not merely be configured.
        self.assertEqual(self.git(clone, 'rev-parse', '@{upstream}'), sha)
        feature_spec = '+refs/heads/kody/feature:refs/remotes/origin/kody/feature'
        specs = self.git_config(clone, 'remote.origin.fetch')
        self.assertEqual(specs.count(develop_spec), 1)   # original retained
        self.assertEqual(specs.count(feature_spec), 1)   # exact, no wildcard
        refs = self.git(clone, 'for-each-ref', '--format=%(refname)',
                        'refs/remotes/origin').splitlines()
        self.assertEqual(set(refs), {'refs/remotes/origin/develop',
                                     'refs/remotes/origin/kody/feature'})
        self.assertEqual(self.git(clone, 'status', '--porcelain'), '')
        self.assertEqual((clone / 'feature.txt').read_text(), 'feature\n')
        # Idempotent: a second run must not add a duplicate fetch entry.
        again = self.cli('handoff-checkout', '--repo', str(clone),
                         '--branch', 'kody/feature', '--sha', sha)
        self.assertEqual(again.returncode, 0, again.stderr)
        self.assertEqual(self.git(clone, 'rev-parse', '@{upstream}'), sha)
        self.assertEqual(self.git_config(clone, 'remote.origin.fetch').count(feature_spec), 1)

    def test_handoff_checkout_existing_local_branch_upstream(self):
        remote, sha = self.make_remote()
        clone = self.make_clone(remote)
        self.git(clone, 'branch', 'kody/feature', sha)
        result = self.cli('handoff-checkout', '--repo', str(clone),
                          '--branch', 'kody/feature', '--sha', sha)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.git(clone, 'rev-parse', 'HEAD'), sha)
        self.assertEqual(self.git(clone, 'rev-parse', '@{upstream}'), sha)

    def test_handoff_checkout_refuses_dirty_before_any_mutation(self):
        remote, sha = self.make_remote()
        clone = self.make_clone(remote)
        (clone / 'untracked.txt').write_text('dirty\n')
        head = self.git(clone, 'rev-parse', 'HEAD')
        before = self.git_config(clone, 'remote.origin.fetch')
        result = self.cli('handoff-checkout', '--repo', str(clone),
                          '--branch', 'kody/feature', '--sha', sha)
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn('worktree must be clean', result.stderr)
        self.assertEqual(self.git(clone, 'rev-parse', 'HEAD'), head)
        self.assertEqual(self.git_config(clone, 'remote.origin.fetch'), before)
        refs = self.git(clone, 'for-each-ref', '--format=%(refname)',
                        'refs/remotes/origin').splitlines()
        self.assertNotIn('refs/remotes/origin/kody/feature', refs)
        self.assertEqual((clone / 'untracked.txt').read_text(), 'dirty\n')

    def test_handoff_checkout_refuses_wrong_sha_without_config_mutation(self):
        remote, sha = self.make_remote()
        clone = self.make_clone(remote)
        head = self.git(clone, 'rev-parse', 'HEAD')
        before = self.git_config(clone, 'remote.origin.fetch')
        result = self.cli('handoff-checkout', '--repo', str(clone),
                          '--branch', 'kody/feature', '--sha', 'f' * 40)
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertIn('does not match', result.stderr)
        self.assertEqual(self.git(clone, 'rev-parse', 'HEAD'), head)
        self.assertEqual(self.git(clone, 'symbolic-ref', '--short', 'HEAD'), 'develop')
        self.assertEqual(self.git_config(clone, 'remote.origin.fetch'), before)
        for bad in ('ABCDEF0123456789abcdef0123456789abcdef01', sha[:39], ''):
            with self.subTest(sha=bad):
                result = self.cli('handoff-checkout', '--repo', str(clone),
                                  '--branch', 'kody/feature', '--sha', bad)
                self.assertEqual(result.returncode, 2, result.stderr)

    def test_handoff_checkout_rejects_unsafe_branches_before_fetch(self):
        remote, sha = self.make_remote()
        clone = self.make_clone(remote)
        for branch in ('../oops', 'HEAD', '-bad', 'a..b', 'a@{0}', 'a//b',
                       'refs/heads/kody/feature', 'x' * 201, 'feature.',
                       'feature.lock', 'a.b.'):
            with self.subTest(branch=branch):
                result = self.cli('handoff-checkout', '--repo', str(clone),
                                  '--branch', branch, '--sha', sha)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertEqual(self.git(clone, 'symbolic-ref', '--short',
                                          'HEAD'), 'develop')
                refs = self.git(clone, 'for-each-ref', '--format=%(refname)',
                                'refs/remotes/origin').splitlines()
                self.assertNotIn('refs/remotes/origin/' + branch, refs)
                self.assertEqual(self.git_config(clone, 'remote.origin.fetch'),
                                 ['+refs/heads/develop:refs/remotes/origin/develop'])

    # ------------------------------------------------------------- safe-run

    def test_safe_run_success_failure_timeout_help_and_invalid_usage(self):
        out = self.tmp / 'run-ok'
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '10',
                          '--', sys.executable, '-c', 'print("ok")')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads((out / 'evidence.json').read_text())['exitCode'], 0)
        self.assertIn('ok', (out / 'stdout.txt').read_text())

        out = self.tmp / 'run-fail'
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '10',
                          '--', sys.executable, '-c', 'import sys; sys.exit(7)')
        self.assertEqual(result.returncode, 7, result.stderr)
        self.assertEqual(json.loads((out / 'evidence.json').read_text())['exitCode'], 7)

        out = self.tmp / 'run-timeout'
        started = time.monotonic()
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '1',
                          '--', sys.executable, '-c', 'import time; time.sleep(5)')
        self.assertEqual(result.returncode, 124, result.stderr)
        self.assertLess(time.monotonic() - started, 8)
        evidence = json.loads((out / 'evidence.json').read_text())
        self.assertTrue(evidence['timedOut'])
        self.assertEqual(evidence['exitCode'], 124)

        help_result = self.cli('safe-run', '--help')
        self.assertEqual(help_result.returncode, 0, help_result.stderr)
        self.assertIn('--out-dir', help_result.stdout)
        self.assertFalse((self.tmp / 'run-help').exists())
        for args in (('safe-run',), ('safe-run', '--out-dir', str(self.tmp / 'run-usage'))):
            result = self.cli(*args)
            self.assertEqual(result.returncode, 2, result.stdout)
        self.assertFalse((self.tmp / 'run-usage').exists())

    def test_safe_run_honors_explicit_long_timeout_without_waiting(self):
        for seconds in (2400.0, 9000.0):
            out = self.tmp / ('long-' + str(int(seconds)))
            started = time.monotonic()
            result = self.cli('safe-run', '--out-dir', str(out),
                              '--timeout', str(int(seconds)),
                              '--', sys.executable, '-c', 'print("done")')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertLess(time.monotonic() - started, 10)
            evidence = json.loads((out / 'evidence.json').read_text())
            self.assertEqual(evidence['timeout'], seconds)
            self.assertFalse(evidence['timedOut'])
            self.assertIn('done', (out / 'stdout.txt').read_text())

    def test_safe_run_terminates_descendants_on_timeout(self):
        marker = 'kod148-descendant-' + self.tmp.name
        program = (
            'import subprocess,sys,time;'
            'subprocess.Popen([sys.executable,"-c","import time;time.sleep(30)",'
            f'"{marker}"]);time.sleep(30)')
        out = self.tmp / 'descendant'
        started = time.monotonic()
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '1',
                          '--', sys.executable, '-c', program)
        self.assertEqual(result.returncode, 124, result.stderr)
        self.assertLess(time.monotonic() - started, 10)
        self.assertEqual(self.live_processes(marker), [])

    def test_safe_run_bounds_output_while_collecting(self):
        out = self.tmp / 'bounded'
        program = ('import sys;sys.stdout.write("A"*3000000);'
                   'sys.stderr.write("B"*2000000)')
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '10',
                          '--', sys.executable, '-c', program)
        self.assertEqual(result.returncode, 0, result.stderr)
        for name in ('stdout', 'stderr'):
            text = (out / (name + '.txt')).read_text()
            self.assertLessEqual(len(text.encode()), mod.MAX_TEXT)
            self.assertIn('OUTPUT SUPPRESSED', text)
            self.assertTrue(json.loads((out / 'evidence.json').read_text())['outputTruncated'][name])

    def test_truncated_output_masks_boundary_fragments_and_keeps_capacity(self):
        # Force the retained tail to start INSIDE each sensitive value.
        values = ('someone' + '@' + 'real-domain.testmail', 'ghp_' + 's' * 40,
                  'secret-head\nprivate-middle\nprivate-suffix')
        for number, value in enumerate(values):
            with self.subTest(value=number):
                cut = 8
                suffix = '\n' + CAPACITY_EVENT
                padding = '\n' + 'P' * (mod.MAX_TEXT - len(value) + cut - len(suffix) - 1)
                payload = 'X' * 100 + value + padding + suffix
                fixture = self.tmp / ('input-' + str(number))
                fixture.write_text(payload)
                env = dict(self.env, API_KEY=value)
                out = self.tmp / ('cropped-' + str(number))
                program = 'import pathlib,sys;sys.stdout.write(pathlib.Path(sys.argv[1]).read_text());sys.exit(1)'
                result = self.cli('safe-run', '--out-dir', str(out), '--',
                                  sys.executable, '-c', program, str(fixture), env=env)
                self.assertEqual(result.returncode, 1, result.stderr)
                text = (out / 'stdout.txt').read_text()
                self.assertNotIn(value[cut:], text)
                self.assertNotIn('private-suffix', text)
                self.assertTrue(mod.has_terminal_capacity(text))
                self.assertLessEqual(len(text.encode()), mod.MAX_TEXT)

    def test_mask_cli_is_idempotent(self):
        raw = 'person' + '@' + 'real-domain.testmail\n'
        first = subprocess.run([sys.executable, str(WRAPPER), 'mask'], input=raw,
                               text=True, capture_output=True, timeout=5, env=self.env)
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertEqual(first.stdout, 'pe***@real-domain.testmail\n')
        second = subprocess.run([sys.executable, str(WRAPPER), 'mask'], input=first.stdout,
                                text=True, capture_output=True, timeout=5, env=self.env)
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertEqual(second.stdout, first.stdout)

    def test_mask_cli_masks_multiline_environment_secrets(self):
        value = 'synthetic-first\nsynthetic-middle\nsynthetic-last'
        raw = value + '\n' + json.dumps(value)
        result = subprocess.run([sys.executable, str(WRAPPER), 'mask'], input=raw,
                                text=True, capture_output=True, timeout=5,
                                env=dict(self.env, API_KEY=value))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, '[REDACTED]\n"[REDACTED]"')

    def test_safe_run_private_files_and_symlink_refusal(self):
        out = self.tmp / 'private'
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '10',
                          '--', sys.executable, '-c', 'print("ok")')
        self.assertEqual(result.returncode, 0, result.stderr)
        for name in ('stdout.txt', 'stderr.txt', 'evidence.json'):
            self.assertEqual((out / name).stat().st_mode & 0o777, 0o600)
        out = self.tmp / 'symlink-target'
        out.mkdir()
        sentinel = self.tmp / 'sentinel'
        sentinel.write_text('keep')
        (out / 'stdout.txt').symlink_to(sentinel)
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '10',
                          '--', sys.executable, '-c', 'print("leak")')
        self.assertEqual(result.returncode, 2, result.stdout)
        self.assertEqual(sentinel.read_text(), 'keep')

    def test_safe_run_masks_emails_tokens_and_command_metadata(self):
        out = self.tmp / 'run-mask'
        program = ('import os;print("mail alice@realmail.example");'
                   'print("bearer Bearer abcdef1234567890");'
                   'print("gh ghp_" + "a"*40);'
                   'print("pat github_pat_" + "b"*40);'
                   'print("key " + os.environ["API_KEY"]);'
                   'import sys;print(sys.argv[-2])')
        env = dict(self.env, API_KEY='FAKE_API_KEY_1234',
                   TOKEN='FAKE_TOKEN_9876')
        result = self.cli('safe-run', '--out-dir', str(out), '--timeout', '10',
                          '--', sys.executable, '-c', program,
                          '--token', 'SEPARATE_TOKEN_VALUE_9999',
                          'fixture@example.invalid', env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        stdout = (out / 'stdout.txt').read_text()
        stderr = (out / 'stderr.txt').read_text()
        evidence = (out / 'evidence.json').read_text()
        combined = stdout + stderr + evidence + result.stdout + result.stderr
        for secret in ('alice@realmail.example', 'abcdef1234567890',
                       'ghp_' + 'a' * 40, 'github_pat_' + 'b' * 40,
                       'FAKE_API_KEY_1234', 'FAKE_TOKEN_9876',
                       'SEPARATE_TOKEN_VALUE_9999'):
            self.assertNotIn(secret, combined)
        self.assertIn('[REDACTED]', combined)
        self.assertIn('al***@realmail.example', combined)
        self.assertIn('fixture@example.invalid', combined)  # test domain stays
        self.assertEqual(json.loads(evidence)['masked'], True)

    # --------------------------------------------------------- phase/capacity

    def test_status_uses_exact_lines_and_never_model_output(self):
        self.assertTrue(mod.phase_is_done('noise\n  phase-done: build  \nlater note', 'build'))
        for text in ('phase-done: build extra', 'x phase-done: build',
                     'phase-done: BUILD', 'phase-done: builder'):
            self.assertFalse(mod.phase_is_done(text, 'build'))
        result = mod.inspect_log(b'phase-done: build\n', 'build',
                                 started_at=0, now=1, status_text='working')
        self.assertFalse(result['phaseDone'])
        self.assertTrue(mod.inspect_log(b'', 'build', started_at=0, now=1,
                                       status_text='phase-done: build')['phaseDone'])

    def test_structured_capacity_ignores_tool_output_and_recovered_errors(self):
        tool = json.dumps({'type': 'item.completed', 'item': {
            'type': 'command_execution', 'aggregated_output': CAPACITY_EVENT}})
        for text in (tool, 'ERROR: Selected model is at capacity\n',
                     json.dumps({'type': 'item.completed', 'item': {
                         'text': 'phase-done: build'}})):
            self.assertFalse(mod.has_terminal_capacity(text))
        self.assertTrue(mod.has_terminal_capacity(tool + '\n' + CAPACITY_EVENT))
        self.assertFalse(mod.has_terminal_capacity(CAPACITY_EVENT +
                         json.dumps({'type': 'turn.completed'})))
        historical = ('ERROR: Selected model is at capacity. Please try a different model.\n'
                      'tokens used\n44,296\n')
        self.assertTrue(mod.has_terminal_capacity(historical, legacy=True))
        self.assertFalse(mod.has_terminal_capacity(historical))

    def test_capacity_waits_after_each_failure_and_respects_budget(self):
        for now in (1, 700):
            decision = mod.inspect_log(CAPACITY_EVENT.encode(), 'build',
                                        started_at=0, now=now)
            self.assertTrue(decision['retry'])
            self.assertEqual(decision['waitSeconds'], 600)
        for now in (10500, 10800):
            self.assertFalse(mod.inspect_log(CAPACITY_EVENT.encode(), 'build',
                                             started_at=0, now=now)['retry'])
        self.assertFalse(mod.inspect_log(CAPACITY_EVENT.encode(), 'build',
                                         started_at=0, now=1, exit_code=0)['retry'])
        self.assertFalse(mod.inspect_log(CAPACITY_EVENT.encode(), 'build',
                         started_at=0, now=1, status_text='phase-done: build')['retry'])
        with self.assertRaises(mod.WrapperError):
            mod.inspect_log(CAPACITY_EVENT.encode(), 'build', started_at=10, now=1)

    def test_inspect_offset_and_status_file(self):
        log = self.tmp / 'log'
        status = self.tmp / 'STATUS.md'
        status.write_text('working')
        log.write_text(CAPACITY_EVENT)
        args = ('inspect', '--log', str(log), '--phase', 'build',
                '--status-file', str(status), '--started-at', '0', '--now', '1')
        self.assertTrue(json.loads(self.cli(*args).stdout)['retry'])
        self.assertFalse(json.loads(self.cli(*args, '--after-bytes',
                         str(len(log.read_bytes()))).stdout)['retry'])
        status.write_text('phase-done: build\nnotes after marker')
        self.assertTrue(json.loads(self.cli(*args).stdout)['phaseDone'])
        self.assertTrue(log.exists())

    # ------------------------------------------------------ shell integration

    def test_shell_integration_exports_root_home_and_keeps_tmpdir(self):
        prompt = self.tmp / 'prompt'
        raw = 'person' + '@' + 'real-domain.testmail'
        secret = 'synthetic-first\nsynthetic-last'
        raw += '\n' + secret
        prompt.write_text(raw)
        program = ('import json,os,pathlib,sys;pathlib.Path(sys.argv[1]).write_text('
                   'json.dumps(dict(home=os.environ["HOME"],prompt=sys.stdin.read())))')
        for mode in ('file', 'stdin'):
            ws = self.tmp / mode
            ws.mkdir()
            observed = ws / 'observed'
            env = dict(self.env, SHELL=str(SHELL), WS=str(ws),
                       TW_WRAPPER_PY=str(WRAPPER), PYTHON=sys.executable,
                       PROGRAM=program, OBSERVED=str(observed), API_KEY=secret)
            if mode == 'file':
                env['TW_PROMPT_FILE'] = str(prompt)
            result = subprocess.run(
                ['bash', '-euc', 'source "$SHELL"; '
                 'tw_fresh_session "$WS/log" "$WS/out" 300 -- '
                 '"$PYTHON" -c "$PROGRAM" "$OBSERVED"'],
                env=env, input=raw, text=True, capture_output=True, timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr)
            data = json.loads(observed.read_text())
            self.assertEqual(data['home'], '/root')
            self.assertEqual(data['prompt'], 'pe***@real-domain.testmail\n[REDACTED]')
            self.assertTrue(Path(self.env['TMPDIR']).is_dir())

    def _loop_fixture(self, body: str):
        ws = self.tmp / ('loop-' + str(len(list(self.tmp.glob('loop-*')))))
        ws.mkdir()
        bin_dir = ws / 'bin'
        bin_dir.mkdir()
        (bin_dir / 'date').write_text('#!/bin/bash\ncat "$FAKE_CLOCK"\n')
        (bin_dir / 'sleep').write_text('''#!/bin/bash
printf '%s\\n' "$1" >> "$FAKE_SLEEPS"
python3 -c 'import sys;print(int(sys.argv[1])+int(float(sys.argv[2])))' "$(cat "$FAKE_CLOCK")" "$1" > "$FAKE_CLOCK"
''')
        (bin_dir / 'codex').write_text('''#!/bin/bash
n=0
[[ -f $FAKE_ATTEMPTS ]] && n=$(cat "$FAKE_ATTEMPTS")
echo $((n+1)) > "$FAKE_ATTEMPTS"
source "$FAKE_BODY"
''')
        for stub in bin_dir.iterdir():
            stub.chmod(0o755)
        (ws / 'body.sh').write_text(body)
        clock = ws / 'clock'
        clock.write_text('1000\n')
        sleeps = ws / 'sleeps'
        attempts = ws / 'attempts'
        log = ws / 'codex.log'
        log.touch()
        env = dict(self.env, PATH=str(bin_dir) + os.pathsep + self.env['PATH'],
                   FAKE_CLOCK=str(clock), FAKE_SLEEPS=str(sleeps),
                   FAKE_ATTEMPTS=str(attempts), FAKE_BODY=str(ws / 'body.sh'),
                   TW_LOG=str(log), WS=str(ws), TW_WRAPPER_PY=str(WRAPPER),
                   SHELL=str(SHELL), STARTED='1000')
        return ws, env, log, clock, sleeps, attempts

    def _run_loop(self, env, *, budget=10800, interval=600):
        return subprocess.run(
            ['bash', '-euc', 'source "$SHELL"; tw_run_loop "$WS/codex.log" '
             'build "$STARTED" "$WS/state" "$INTERVAL" "$BUDGET" 9000 "$WS/STATUS.md" -- '
             'codex exec --json --full-auto "$WS/prompt"'],
            env=dict(env, INTERVAL=str(interval), BUDGET=str(budget)),
            text=True, capture_output=True, timeout=30)

    def test_shell_loop_capacity_waits_once_then_fresh_success_stops(self):
        body = '''case "$n" in
  0) printf '%s\\n' '{"type":"turn.failed","error":{"message":"at capacity"}}'; exit 1 ;;
  1) printf '%s\\n' 'phase-done: build' > "$WS/STATUS.md" ;;
  *) exit 9 ;;
esac
'''
        ws, env, log, clock, sleeps, attempts = self._loop_fixture(body)
        # Prior capacity in the retained log cannot influence a fresh attempt.
        log.write_text(CAPACITY_EVENT)
        prompt = ws / 'prompt'
        prompt.write_text('entire prompt')
        body = 'cat > "$WS/input-$n"\n' + body
        (ws / 'body.sh').write_text(body)
        result = self._run_loop(dict(env, TW_PROMPT_FILE=str(prompt)))
        self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
        self.assertEqual(attempts.read_text().strip(), '2')
        self.assertEqual([float(x) for x in sleeps.read_text().splitlines()], [600.0])
        self.assertEqual(clock.read_text().strip(), '1600')
        self.assertEqual((ws / 'input-0').read_text(), 'entire prompt')
        self.assertEqual((ws / 'input-1').read_text(), 'entire prompt')
        for out in (ws / 'state').glob('run-*'):
            self.assertEqual(json.loads((out / 'evidence.json').read_text())['timeout'], 9000)

    def test_shell_loop_noncapacity_missing_marker_and_deadline_fail(self):
        for body, expected in (("echo 'phase-done: build'", 1), ('exit 7', 7),
                               ('echo \'ERROR: at capacity\'; exit 1', 1)):
            ws, env, log, clock, sleeps, attempts = self._loop_fixture(body)
            log.write_text(CAPACITY_EVENT)
            result = self._run_loop(env)
            self.assertEqual(result.returncode, expected, result.stderr)
            self.assertEqual(attempts.read_text().strip(), '1')
            self.assertFalse(sleeps.exists())
        always = '''printf '%s\\n' '{"type":"turn.failed","error":{"message":"at capacity"}}'; exit 1'''
        ws, env, log, clock, sleeps, attempts = self._loop_fixture(always)
        result = self._run_loop(env, budget=650)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(attempts.read_text().strip(), '2')
        self.assertEqual([float(x) for x in sleeps.read_text().splitlines()], [600])
        for out in (ws / 'state').glob('run-*'):
            self.assertLessEqual(json.loads((out / 'evidence.json').read_text())['timeout'], 650)

    def test_shell_loop_retries_capacity_after_truncated_output(self):
        body = '''if [[ $n == 0 ]]; then
python3 -c 'print("X" * 2000000)'
printf '%s\\n' '{"type":"turn.failed","error":{"message":"at capacity"}}'
exit 1
fi
printf '%s\\n' 'phase-done: build' > "$WS/STATUS.md"
'''
        ws, env, log, clock, sleeps, attempts = self._loop_fixture(body)
        result = self._run_loop(env)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(attempts.read_text().strip(), '2')
        self.assertEqual(sleeps.read_text().splitlines(), ['600.0'])

    def test_verbose_output_preserves_terminal_event_and_kills_detached_pipes(self):
        out = self.tmp / 'tail'
        program = 'import sys; print("A" * 2000000); print(' + repr(CAPACITY_EVENT) + ')'
        result = self.cli('safe-run', '--out-dir', str(out), '--', sys.executable, '-c', program)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(mod.has_terminal_capacity((out / 'stdout.txt').read_text()))
        self.assertTrue(json.loads((out / 'evidence.json').read_text())['outputTruncated']['stdout'])
        marker = 'kod148-orphan-' + self.tmp.name
        program = ('import subprocess,sys;subprocess.Popen([sys.executable,"-c",'
                   '"import time;time.sleep(30)",' + repr(marker) +
                   '],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)')
        result = self.cli('safe-run', '--out-dir', str(self.tmp / 'orphan'),
                          '--', sys.executable, '-c', program)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.live_processes(marker), [])

    def test_completed_phase_resumes_without_new_session(self):
        ws, env, log, clock, sleeps, attempts = self._loop_fixture('exit 9')
        (ws / 'STATUS.md').write_text('phase-done: build\nother notes')
        self.assertEqual(self._run_loop(env).returncode, 0)
        self.assertFalse(attempts.exists())

    def test_safe_run_signal_cleans_owned_group(self):
        pid_file = self.tmp / 'child-pid'
        program = ('import os,time;from pathlib import Path;'
                   'Path(' + repr(str(pid_file)) + ').write_text(str(os.getpid()));time.sleep(30)')
        proc = subprocess.Popen([sys.executable, str(WRAPPER), 'safe-run',
                                 '--out-dir', str(self.tmp / 'signal'), '--',
                                 sys.executable, '-c', program], env=self.env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        deadline = time.monotonic() + 5
        while not pid_file.exists() and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertTrue(pid_file.exists())
        proc.send_signal(signal.SIGTERM)
        _, err = proc.communicate(timeout=10)
        self.assertEqual(proc.returncode, 143, err)
        child = int(pid_file.read_text())
        with self.assertRaises(ProcessLookupError):
            os.kill(child, 0)

    def test_install_contract_keeps_ocdev_tmp_helper_readable(self):
        rows = {}
        for line in (SOURCES / 'README.md').read_text().splitlines():
            columns = [part.strip().strip('`') for part in line.split('|')]
            if len(columns) == 6 and columns[2].startswith('/'):
                rows[columns[2]] = tuple(columns[3:5])
        self.assertEqual(rows['/srv/ops/bin/opencode-writer/p3/job-tmp.sh'],
                         ('root:root', '0755'))
        self.assertEqual(rows['/home/ocdev/bin/job-tmp.sh'],
                         ('ocdev:ocdev', '0755'))

    def test_decision_field_prints_json_booleans(self):
        result = subprocess.run(
            ['bash', '-euc', 'source "$SHELL"; '
             'printf "%s\\n" \'{"retry": true, "waitSeconds": 600.0}\' | '
             'tw_decision_field retry'],
            env=dict(self.env, SHELL=str(SHELL)),
            text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), 'true')


if __name__ == '__main__':
    unittest.main(verbosity=2)
