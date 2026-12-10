#!/usr/bin/env python3
"""Fault injection for verified-save-before-restore and artifact isolation."""
import argparse
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / 'p3'))
import adapters
from process import Result


class CollectionTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix='kod-collection-'))
        self.repo = self.base / 'repo'
        self.repo.mkdir()
        self.git('init', '-q')
        self.git('config', 'user.name', 'Fixture')
        self.git('config', 'user.email', 'fixture@example.invalid')
        (self.repo / 'tracked').write_text('before\n')
        self.git('add', '.')
        self.git('commit', '-qm', 'base')
        self.artifacts = self.base / 'artifacts'
        self.artifacts.mkdir()
        prompt = self.base / 'prompt'
        prompt.write_text('fixture')
        args = argparse.Namespace(profile='box', cwd=self.repo, sha=self.git('rev-parse', 'HEAD').decode().strip(),
                                  job='fixture', prompt=prompt)
        self.adapter = adapters.Adapter(args, self.artifacts)
        self.adapter.validate_write()
        self.real_run = adapters.run

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.repo), *args])

    def fake_run(self, command, out, err, seconds, **kw):
        if command[0] != 'opencode':
            return self.real_run(command, out, err, seconds, **kw)
        (self.repo / 'tracked').write_text('partial\n')
        (self.repo / 'binary').write_bytes(b'\x00\x01\x02')
        (self.repo / 'untracked').write_text('saved\n')
        self.git('add', 'tracked', 'binary')
        Path(out).write_bytes(b'')
        Path(err).write_bytes(b'HTTP 429')
        return Result(1, .01, 'exit')

    def attempt(self):
        return self.adapter.write_attempt('fixture/model', 10,
                                          patch_path=self.artifacts / 'attempt.patch',
                                          status_path=self.artifacts / 'attempt.status')

    def test_failed_publication_blocks_restore_and_keeps_previous_latest(self):
        (self.artifacts / 'latest.patch').write_bytes(b'earlier-verified-bytes')
        with patch.object(adapters, 'run', side_effect=self.fake_run), \
             patch.object(self.adapter, '_save_patch_and_status', side_effect=OSError('injected save')):
            self.attempt()
        self.assertFalse(self.adapter.collection_ok)
        self.assertFalse(self.adapter.prepare_next_attempt())
        self.assertEqual((self.repo / 'tracked').read_text(), 'partial\n')
        self.assertTrue((self.repo / 'untracked').exists())
        self.assertEqual((self.artifacts / 'latest.patch').read_bytes(), b'earlier-verified-bytes')
        self.assertIn(b'partial', self.adapter.collected_patch.read_bytes())

    def test_staged_binary_untracked_saved_before_restore_handoff_untouched(self):
        (self.repo / 'WRITER-RESULT.json').write_text('guard')
        with patch.object(adapters, 'run', side_effect=self.fake_run):
            self.attempt()
        saved = (self.artifacts / 'attempt.patch').read_bytes()
        self.assertIn(b'GIT binary patch', saved)
        self.assertIn(b'untracked', saved)
        self.assertIn(b'partial', saved)
        self.assertTrue(self.adapter.prepare_next_attempt())
        self.assertEqual((self.repo / 'tracked').read_text(), 'before\n')
        self.assertEqual(self.git('diff', '--cached'), b'')
        self.assertFalse((self.repo / 'binary').exists())
        self.assertTrue(list(self.artifacts.glob('quarantine-*/untracked')))
        self.assertEqual((self.repo / 'WRITER-RESULT.json').read_text(), 'guard')
        self.assertEqual((self.artifacts / 'attempt.patch').read_bytes(), saved)

    def test_validation_failure_blocks_restore_even_on_capacity_exit(self):
        with patch.object(adapters, 'run', side_effect=self.fake_run), \
             patch.object(adapters, 'valid_patch', return_value=False):
            self.attempt()
        self.assertFalse(self.adapter.collection_ok)
        self.assertFalse(self.adapter.saved_attempt)
        self.assertFalse(self.adapter.prepare_next_attempt())
        self.assertEqual((self.repo / 'tracked').read_text(), 'partial\n')
        self.assertIn(b'partial', (self.artifacts / 'attempt.patch').read_bytes())

    def test_collected_patch_failure_never_labels_previous_patch_current(self):
        (self.artifacts / 'latest.patch').write_bytes(b'previous')
        def failed_collection(*_):
            self.adapter.collection_ok = False
            return Result(1, .01, 'exit')
        with patch.object(self.adapter, '_write', side_effect=failed_collection):
            self.attempt()
        self.assertEqual((self.artifacts / 'attempt.patch').read_bytes(), b'')
        self.assertEqual((self.artifacts / 'latest.patch').read_bytes(), b'previous')


if __name__ == '__main__':
    unittest.main()
