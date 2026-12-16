#!/usr/bin/env python3
"""Injected-clock behavioral checks; WRITER_SOURCE selects baseline or candidate."""
import argparse
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SOURCE = Path(os.environ.get('WRITER_SOURCE', Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(SOURCE / 'p3'))
import cli
from process import Result


class DeadlineTests(unittest.TestCase):
    def scenario(self, durations):
        directory = Path(tempfile.mkdtemp(prefix='kod-deadline-'))
        models = ('fixture/one', 'fixture/two', 'fixture/three')
        clock, budgets, resets = [0], [], []
        args = argparse.Namespace(command='write', profile='box', prompt=directory / 'prompt',
                                  failed_rounds_evidence=None)
        args.prompt.write_text('fixture')
        class FakeAdapter:
            collection_ok = True
            last_excluded_handoff = []
            def __init__(self, *_):
                pass
            def validate_write(self):
                pass
            def run_model(self, model, out, err, seconds):
                out.write_text('\n'.join(models) if model is None else
                               '{"type":"text","part":{"type":"text","text":"KOD_PROBE_OK"}}')
                err.write_bytes(b'')
                clock[0] += 20 if model is None else 10
                return Result(0, 10, 'exit')
            def write(self, model, remaining):
                return self.write_attempt(model, remaining, patch_path=directory / 'latest.patch',
                                          status_path=directory / 'status-after.txt')
            def write_attempt(self, model, remaining, *, patch_path, status_path):
                budgets.append(remaining)
                clock[0] += durations[len(budgets) - 1]
                patch_path.write_bytes(b'')
                status_path.write_bytes(b'')
                (directory / 'writer.stdout').write_bytes(b'')
                (directory / 'writer.stderr').write_bytes(b'HTTP 429')
                return Result(1, durations[len(budgets) - 1], 'exit')
            def prepare_next_attempt(self):
                resets.append(clock[0])
                return True
        with patch.object(cli, 'Adapter', FakeAdapter), patch.object(cli, 'PROFILES', {'box': models}), \
             patch.object(cli.time, 'monotonic', side_effect=lambda: clock[0]):
            rc = cli.execute(args, directory)
        return rc, budgets, resets, json.loads((directory / 'result.json').read_text())

    def test_shared_900_cap_includes_catalog_probe_and_all_attempts(self):
        rc, budgets, resets, meta = self.scenario([500, 350, 1])
        self.assertEqual(rc, 1)
        self.assertEqual(budgets, [850, 350])
        self.assertEqual(resets, [550])
        self.assertEqual(len(meta['attempts']), 2)

    def test_all_capacity_candidates_exhaust_without_final_reset(self):
        rc, budgets, resets, meta = self.scenario([1, 1, 1])
        self.assertEqual(rc, 1)
        self.assertEqual(budgets, [850, 849, 848])
        self.assertEqual(len(resets), 2)
        self.assertEqual(len(meta['attempts']), 3)


if __name__ == '__main__':
    unittest.main()
