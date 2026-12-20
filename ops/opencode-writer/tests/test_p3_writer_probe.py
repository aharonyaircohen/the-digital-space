#!/usr/bin/env python3
"""Actual CLI, Bash OpenCode stub; no installed model, API or units."""
import importlib.util
import itertools
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / 'p3'))
import cli
import profiles
import process


class WriterTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix='kod-p3-'))
        self.package = self.base / 'package'
        shutil.copytree(SOURCE / 'p3', self.package / 'p3')
        shutil.copy2(SOURCE / 'ocdev-writer', self.package / 'ocdev-writer')
        # Short constants only in the fixture copy; production has no override knobs.
        p = self.package / 'p3/process.py'
        p.write_text(p.read_text().replace('CHAIN_SECONDS = 900', 'CHAIN_SECONDS = 2')
                     .replace('PROBE_SECONDS = 25', 'PROBE_SECONDS = .3')
                     .replace('TEARDOWN_SECONDS = 3', 'TEARDOWN_SECONDS = .4'))
        self.bin = self.base / 'bin'
        self.bin.mkdir()
        self.repo = self.base / 'repo'
        self.repo.mkdir()
        self.git('init', '-q')
        self.git('config', 'user.email', 'fixture@example.invalid')
        self.git('config', 'user.name', 'Fixture')
        (self.repo / 'file').write_text('before\n')
        self.git('add', '.')
        self.git('commit', '-qm', 'initial')
        self.prompt = self.base / 'prompt'
        self.prompt.write_text('fixture writer instruction')
        self.stub('''
if [[ $2 == models ]]; then
 printf '%s\\n' opencode/hy4-flash-free opencode/subq-savant-1.4-free opencode/big-pickle
 exit 0
fi
[[ $2 == run && $3 == --format && $4 == json && $5 == --model ]] || exit 91
printf '%s\\n' "$6" >> "''' + str(self.base / 'calls') + '''"
if [[ $7 == 'Reply with exactly KOD_PROBE_OK. Answer only; do not use tools.' ]]; then
 printf '%s\\n' '{"type":"text","part":{"type":"text","text":"KOD_PROBE_OK"}}'
 exit 0
fi
[[ $7 == 'fixture writer instruction' ]] || exit 92
printf 'after\\n' > file
printf '\\000\\001\\377' > binary
exit 0
''')

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.repo), *args], stderr=subprocess.STDOUT)

    def stub(self, body):
        p = self.bin / 'opencode'
        p.write_text('#!/bin/bash\nset -eu\n' + body)
        p.chmod(0o755)

    def invoke(self, command='write', *extra):
        env = dict(os.environ, PATH=str(self.bin) + ':/usr/bin:/bin', REVIEW_PROVIDER_SECRET='synthetic')
        args = ['sh', str(self.package / 'ocdev-writer'), command, '--profile', 'box',
                '--artifacts-parent', str(self.base), '--cwd', str(self.repo)]
        if command == 'write':
            sha = subprocess.check_output(['git', '-C', str(self.repo), 'rev-parse', 'HEAD']).decode().strip()
            args += ['--prompt', str(self.prompt), '--job', 'fixture', '--sha', sha]
        result = subprocess.run(args + list(extra), env=env, capture_output=True, text=True, timeout=12)
        directory = next((Path(line.split('=', 1)[1]) for line in result.stdout.splitlines()
                          if line.startswith('artifacts=')), None)
        return result, directory

    def test_actual_success_probes_all_before_write_binary_snapshot_real_index(self):
        before = (self.repo / '.git/index').read_bytes()
        result, d = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        metadata = json.loads((d / 'result.json').read_text())
        self.assertTrue(metadata['code_written'])
        self.assertEqual(metadata['selected'], profiles.BOX[0])
        self.assertEqual(metadata['writer_exit'], 0)
        self.assertEqual((self.base / 'calls').read_text().splitlines(),
                         [profiles.ZEN[0], profiles.ZEN[1], 'opencode/big-pickle', profiles.ZEN[0]])
        self.assertIn(b'GIT binary patch', (d / 'latest.patch').read_bytes())
        self.assertEqual(before, (self.repo / '.git/index').read_bytes())
        self.assertEqual(d.stat().st_mode & 0o777, 0o700)
        self.assertIn('missing-catalog', (d / 'probes.tsv').read_text())

    def test_actual_failure_preserves_patch_writer_exit_separate(self):
        p = self.bin / 'opencode'
        p.write_text(p.read_text().replace("printf 'after\\n' > file", "printf 'after\\n' > file")
                     .replace("printf '\\000\\001\\377' > binary\nexit 0", "printf '\\000\\001\\377' > binary\nexit 7"))
        r, d = self.invoke()
        self.assertEqual(r.returncode, 1, r.stderr)
        m = json.loads((d / 'result.json').read_text())
        self.assertEqual(m['writer_exit'], 7)
        self.assertFalse(m['code_written'])
        self.assertTrue((d / 'latest.patch').stat().st_size)

    def test_allfail_exact_streams_catalog_gate_and_no_codex_auto(self):
        self.stub('''if [[ $2 == models ]]; then printf '%s\\n' opencode/hy4-flash-free opencode/subq-savant-free; exit; fi
printf 'KOD_PROBE_OK\\n'; printf 'quota exhausted\\n' >&2; exit 9
''')
        r, d = self.invoke('probe')
        self.assertEqual(r.returncode, 1)
        self.assertEqual((d / 'probe-00.stdout').read_bytes(), b'KOD_PROBE_OK\n')
        self.assertEqual((d / 'probe-00.stderr').read_bytes(), b'quota exhausted\n')
        self.assertIn('\t9\t', (d / 'probes.tsv').read_text())
        self.assertIsNone(json.loads((d / 'result.json').read_text())['selected'])
        self.assertEqual((d / 'probe-01.stdout').read_bytes(), b'')

    def test_actual_profiles_and_catalog_commands(self):
        r, d = self.invoke('profiles')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)['box'], list(profiles.BOX))
        self.assertIsNone(d)
        r, d = self.invoke('catalog')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('opencode/hy4-flash-free\tavailable', r.stdout)
        self.assertFalse((self.base / 'calls').exists())

    def test_parser_rejects_empty_echo_raw_and_nontext(self):
        for raw in (b'', b'KOD_PROBE_OK', b'{"text":"KOD_PROBE_OK"}',
                    b'{"type":"text","part":{"type":"text","text":"Reply KOD_PROBE_OK"}}'):
            self.assertFalse(cli.answer_ok(raw))
        self.assertTrue(cli.answer_ok(b'{"type":"text","part":{"type":"text","text":"KOD_PROBE_OK"}}'))

    def test_missing_tool_and_catalog_failure(self):
        (self.bin / 'opencode').rename(self.bin / 'retained-stub')
        r, d = self.invoke('probe')
        self.assertEqual(r.returncode, 2)
        self.assertIn('No such file', (d / 'catalog.stderr').read_text())
        self.assertFalse((d / 'probes.tsv').exists())

    def test_profiles_and_mac_contract_rejection_before_catalog(self):
        self.assertEqual(len(profiles.ZEN), 10)
        self.assertEqual(len(profiles.BOX), 17)
        self.assertNotIn('opencode/subq-savant-free', profiles.BOX)
        self.assertEqual(profiles.PROFILES['mac'], profiles.ZEN)
        r, d = self.invoke('write', '--profile', 'mac')
        self.assertEqual(r.returncode, 2)
        self.assertIn('user-verified', r.stderr)
        self.assertFalse((d / 'catalog.stdout').exists())

    def test_profile_policy_block_order_and_uniqueness(self):
        # Policy lives in profiles.py; assert invariants, not the model lists.
        self.assertEqual(profiles.PROFILES['ocdev'], profiles.ZEN)
        self.assertEqual(profiles.PROFILES['mac'], profiles.ZEN)
        self.assertEqual(profiles.BOX[:len(profiles.ZEN)], profiles.ZEN)
        tail = profiles.BOX[len(profiles.ZEN):]
        blocks = [provider for provider, _ in itertools.groupby(
            tail, key=lambda model: model.split('/', 1)[0])]
        self.assertEqual(blocks, ['nvidia-free', 'openrouter-free'])
        for name, sequence in profiles.PROFILES.items():
            self.assertEqual(len(sequence), len(set(sequence)), name)
            self.assertNotIn('nvidia-free/minimax-m3.1-flash', sequence, name)

    def test_output_inside_repo_rejected_and_missing_prompt(self):
        r, d = self.invoke('write', '--artifacts-parent', str(self.repo))
        self.assertEqual(r.returncode, 2)
        self.assertIn('outside Git', r.stderr)
        self.prompt.rename(self.base / 'retained-prompt')
        r, d = self.invoke()
        self.assertEqual(r.returncode, 2)
        self.assertFalse((d / 'catalog.stdout').exists())

    def test_external_marker_only_with_two_failed_rounds(self):
        self.stub('if [[ $2 == models ]]; then exit 0; fi\nexit 99\n')
        evidence = self.base / 'external.json'
        evidence.write_text(json.dumps({'verified_by': 'fixture human', 'rounds': [
            {'engine': 'opencode', 'failed': True, 'artifact': 'round1'},
            {'engine': 'opencode', 'failed': True, 'artifact': 'round2'}]}))
        r, d = self.invoke('probe', '--failed-rounds-evidence', str(evidence))
        self.assertEqual(r.returncode, 1)
        self.assertIn(profiles.CODEX_MARKER, r.stdout)

    def test_probe_timeout_and_chain_cap(self):
        self.stub('if [[ $2 == models ]]; then printf "%s\\n" ' + ' '.join(profiles.BOX) + '; exit; fi\nsleep 8\n')
        before = time.monotonic()
        r, d = self.invoke('probe')
        self.assertEqual(r.returncode, 1)
        self.assertLess(time.monotonic() - before, 5)
        tsv = (d / 'probes.tsv').read_text()
        self.assertIn('timeout', tsv)
        self.assertIn('chain-deadline', tsv)

    def signal_writer(self, signum):
        p = self.bin / 'opencode'
        p.write_text(p.read_text().replace("printf '\\000\\001\\377' > binary\nexit 0", 'touch started\nsleep 8'))
        env = dict(os.environ, PATH=str(self.bin) + ':/usr/bin:/bin')
        sha = subprocess.check_output(['git', '-C', str(self.repo), 'rev-parse', 'HEAD']).decode().strip()
        child = subprocess.Popen(['sh', str(self.package / 'ocdev-writer'), 'write', '--profile', 'box',
             '--cwd', str(self.repo), '--artifacts-parent', str(self.base), '--prompt', str(self.prompt),
             '--job', 'signal', '--sha', sha], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        until = time.monotonic() + 4
        while not (self.repo / 'started').exists() and time.monotonic() < until:
            time.sleep(.02)
        self.assertTrue((self.repo / 'started').exists())
        child.send_signal(signum)
        out, err = child.communicate(timeout=6)
        self.assertEqual(child.returncode, 1, err)
        d = Path(out.decode().split('artifacts=')[1].splitlines()[0])
        self.assertEqual(json.loads((d / 'result.json').read_text())['writer_exit'], 128 + signum)
        self.assertTrue((d / 'latest.patch').stat().st_size)

    def test_writer_term_quiesces_then_snapshots(self):
        self.signal_writer(signal.SIGTERM)

    def test_writer_int_quiesces_then_snapshots(self):
        self.signal_writer(signal.SIGINT)

    def test_writer_timeout_quiesces_and_keeps_patch(self):
        p = self.bin / 'opencode'
        p.write_text(p.read_text().replace("printf '\\000\\001\\377' > binary\nexit 0", 'sleep 8'))
        r, d = self.invoke()
        self.assertEqual(r.returncode, 1, r.stderr)
        self.assertEqual(json.loads((d / 'result.json').read_text())['writer_exit'], 124)
        self.assertTrue((d / 'latest.patch').stat().st_size)

    def test_cli_permission_failure_before_model_command(self):
        self.base.chmod(0o755)
        # The launcher allocates scratch before CLI validation. Give the
        # demoted process its own writable parent even under private TMPDIR.
        scratch = self.base / 'scratch'
        scratch.mkdir()
        scratch.chmod(0o777)
        parent = self.base / 'denied'
        parent.mkdir(mode=0o500)
        def unprivileged():
            if os.geteuid() == 0:
                os.setgid(65534)
                os.setuid(65534)
        r = subprocess.run(['sh', str(self.package / 'ocdev-writer'), 'probe', '--profile', 'box',
                            '--artifacts-parent', str(parent)], capture_output=True, text=True,
                           env=dict(os.environ, TMPDIR=str(scratch)),
                           preexec_fn=unprivileged, timeout=4)
        self.assertEqual(r.returncode, 2)
        self.assertIn('Permission denied', r.stderr)
        self.assertFalse((self.base / 'calls').exists())

    def test_environment_is_minimal(self):
        self.assertNotIn('REVIEW_PROVIDER_SECRET', process.clean_env())

    def test_process_stops_descendant_after_leader_exit(self):
        sentinel = self.base / 'late'
        command = ['bash', '-c', '(sleep .4; touch "$1") & exit 0', 'fixture', str(sentinel)]
        result = process.run(command, self.base / 'out', self.base / 'err', 2)
        self.assertEqual(result.rc, 0)
        time.sleep(.5)
        self.assertFalse(sentinel.exists())


if __name__ == '__main__':
    unittest.main()
