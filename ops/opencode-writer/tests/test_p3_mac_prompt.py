#!/usr/bin/env python3
"""Offline Mac argv regression: a relocated executable, never the real Mac."""
import argparse
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'p3'))
import adapters
import profiles


class MacPromptTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix='kod-mac-prompt-'))
        self.prompt = self.base / 'prompt'
        self.prompt.write_text('ordinary prompt', encoding='utf-8')
        self.contract = self.base / 'contract.json'
        self.contract.write_text(json.dumps({'verified_by': 'fixture owner',
                                             'argv': ['{prompt}', '{model}']}))
        self.runner = self.base / 'runner'
        self.runner.write_text(
            '#!/usr/bin/python3\nimport json,sys\nfrom pathlib import Path\n'
            'p=Path(__file__).parent\n'
            '(p/"argv.json").write_text(json.dumps(sys.argv[1:]))\n')
        self.runner.chmod(0o700)
        (self.base / 'out').mkdir()
        (self.base / 'out/latest.patch').write_text(
            'diff --git a/fixture.txt b/fixture.txt\n'
            '--- a/fixture.txt\n+++ b/fixture.txt\n@@ -1 +1 @@\n-before\n+after\n')
        (self.base / 'out/status-after.txt').write_text(' M fixture.txt\n')
        self.args = argparse.Namespace(profile='mac', job='fixture', sha='abcdef0',
                                       prompt=self.prompt, mac_contract=self.contract)
        self.adapter = adapters.Adapter(self.args, self.base)

    def invoke(self, text, model='opencode/big-pickle'):
        self.prompt.write_text(text, encoding='utf-8')
        self.adapter.validate_write()
        with patch.object(adapters, 'MAC_RUNNER', self.runner):
            result = self.adapter.write(model, 3)
        self.assertEqual(result.rc, 0)
        self.assertTrue(self.adapter.collection_ok)
        self.assertEqual(json.loads((self.base / 'argv.json').read_text()), [text, model])

    def test_stub_receives_text_as_single_argument(self):
        for text in ('ordinary prompt', '--leading-option\nשלום\n$(touch forbidden); `x`\n',
                     '', 'é' * (120 * 1024 // 2)):
            with self.subTest(length=len(text)):
                self.invoke(text)

    def test_allowed_free_model(self):
        self.invoke('prompt', 'opencode/hy4-flash-free')

    def test_prompt_is_validated_once_before_invocation(self):
        self.adapter.validate_write()
        self.prompt.write_text('replaced after validation')
        with patch.object(adapters, 'MAC_RUNNER', self.runner):
            self.adapter.write('opencode/big-pickle', 3)
        self.assertEqual(json.loads((self.base / 'argv.json').read_text())[0], 'ordinary prompt')

    def test_invalid_prompt_never_reaches_runner(self):
        directory = self.base / 'directory'
        directory.mkdir()
        fifo = self.base / 'fifo'
        os.mkfifo(fifo)
        link = self.base / 'link'
        link.symlink_to(self.prompt)
        for candidate in (directory, fifo, link, self.base / 'absent'):
            with self.subTest(path=candidate), self.assertRaises((ValueError, OSError)):
                self.args.prompt = candidate
                self.adapter.validate_write()
        self.args.prompt = self.prompt
        for raw in (b'x' * (120 * 1024 + 1), b'a\0b', b'\xff'):
            with self.subTest(size=len(raw)), self.assertRaises(ValueError):
                self.prompt.write_bytes(raw)
                self.adapter.validate_write()
        self.assertFalse((self.base / 'argv.json').exists())

    def test_permission_denied_is_not_bypassed(self):
        with patch.object(adapters.os, 'open', side_effect=PermissionError('fixture denied')):
            with self.assertRaises(PermissionError):
                self.adapter.validate_write()
        self.assertFalse((self.base / 'argv.json').exists())

    def test_invalid_model_never_invokes_runner(self):
        self.adapter.validate_write()
        with patch.object(adapters, 'run', side_effect=AssertionError('must not launch')):
            for model in ('nvidia-free/mistral-large-4', 'opencode/paid', '--help',
                          'opencode/hy4-flash-free\n', 'opencode/-free'):
                with self.subTest(model=model), self.assertRaises(ValueError):
                    self.adapter.write(model, 3)

    def test_contract_still_requires_verified_placeholder_structure(self):
        for contract in ({'argv': ['{prompt}']},
                         {'verified_by': ' ', 'argv': ['{prompt}']},
                         {'verified_by': 'owner', 'argv': ['prefix{prompt}']},
                         {'verified_by': 'owner', 'argv': ['{unknown}']},
                         {'verified_by': 'owner', 'argv': [42]}):
            with self.subTest(contract=contract), self.assertRaises(ValueError):
                self.contract.write_text(json.dumps(contract))
                self.adapter.validate_write()

    def test_alpha_models_excluded_from_all_profiles(self):
        for name, models in {'ZEN': profiles.ZEN, 'BOX': profiles.BOX,
                             **profiles.PROFILES}.items():
            with self.subTest(profile=name):
                self.assertFalse([model for model in models if '-alpha-' in model])


if __name__ == '__main__':
    unittest.main()
