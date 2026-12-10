#!/usr/bin/env python3
"""Offline regression tests for writer retry/fallback/guards.

Usage: python3 .../test_p3_writer_retry.py [source-root]

When source-root is omitted, uses the candidate source tree. Tests execute the
selected source package (copied into a temp fixture) so they can demonstrate
base red vs candidate green.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve()
DEFAULT_SOURCE = HERE.parents[1]
SOURCE = Path(os.environ.get('WRITER_SOURCE', DEFAULT_SOURCE))
if len(sys.argv) > 1 and Path(sys.argv[1]).is_dir():
    SOURCE = Path(sys.argv.pop(1)).resolve()
# Policy assertions use the candidate helper; behavioral fixtures execute SOURCE.
sys.path.insert(0, str(DEFAULT_SOURCE / 'p3'))
from write_policy import classify_failure, filter_patch_bytes, filter_status_bytes, is_capacity_failure


def make_fixture(base):
    pkg = base / 'pkg'
    shutil.copytree(SOURCE / 'p3', pkg / 'p3')
    shutil.copy2(SOURCE / 'ocdev-writer', pkg / 'ocdev-writer')
    # Keep tests fast and deterministic; production values unchanged in source.
    p = pkg / 'p3/process.py'
    text = p.read_text()
    text = text.replace('CHAIN_SECONDS = 900', 'CHAIN_SECONDS = 3')
    text = text.replace('PROBE_SECONDS = 25', 'PROBE_SECONDS = .2')
    text = text.replace('TEARDOWN_SECONDS = 3', 'TEARDOWN_SECONDS = .2')
    p.write_text(text)
    return pkg


class RetryFixture(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix='kod-writer-retry-'))
        self.pkg = make_fixture(self.base)
        self.bin = self.base / 'bin'
        self.bin.mkdir()
        self.repo = self.base / 'repo'
        self.repo.mkdir()
        self.git('init', '-q')
        self.git('config', 'user.email', 'fixture@example.invalid')
        self.git('config', 'user.name', 'Fixture')
        (self.repo / 'tracked.txt').write_text('before\n')
        self.git('add', '.')
        self.git('commit', '-qm', 'initial')
        self.prompt = self.base / 'prompt.txt'
        self.prompt.write_text('fixture writer instruction')
        self.calls = self.base / 'calls.log'
        self.behavior = self.base / 'behavior.json'
        self.behavior.write_text(json.dumps({}))

    def git(self, *args, check=True):
        cmd = ['git', '-C', str(self.repo), *args]
        if check:
            return subprocess.check_output(cmd, stderr=subprocess.STDOUT)
        return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

    def write_stub(self, body):
        p = self.bin / 'opencode'
        p.write_text('#!/bin/bash\nset -eu\n' + body)
        p.chmod(0o755)

    def set_behavior(self, data):
        self.behavior.write_text(json.dumps(data))

    def install_stateful_stub(self):
        # Stub reads behavior.json for per-model write outcomes.
        body = r"""
CALLS="__CALLS__"
BEHAVIOR="__BEHAVIOR__"
if [[ ${1:-} == --standalone && ${2:-} == models ]]; then
  python3 - <<'PY' "$BEHAVIOR"
import json,sys
b=json.load(open(sys.argv[1]))
for m in b.get('catalog', []):
    print(m)
PY
  exit 0
fi
[[ ${1:-} == --standalone && ${2:-} == run && ${3:-} == --format && ${4:-} == json && ${5:-} == --model ]] || exit 91
MODEL="${6:-}"
printf '%s\n' "$MODEL" >> "$CALLS"
PROMPT="${7:-}"
if [[ "$PROMPT" == 'Reply with exactly KOD_PROBE_OK. Answer only; do not use tools.' ]]; then
  python3 - <<'PY' "$BEHAVIOR" "$MODEL"
import json,sys
b=json.load(open(sys.argv[1])); m=sys.argv[2]
p=b.get('probe',{}).get(m,{})
msg=p.get('stdout','{"type":"text","part":{"type":"text","text":"KOD_PROBE_OK"}}')
err=p.get('stderr','')
rc=int(p.get('rc',0))
import sys as _s
if msg: print(msg)
if err: print(err, file=_s.stderr)
raise SystemExit(rc)
PY
  exit $?
fi
# write attempt
python3 - <<'PY' "$BEHAVIOR" "$MODEL" "$PWD"
import json,os,sys
b=json.load(open(sys.argv[1])); model=sys.argv[2]; cwd=sys.argv[3]
w=b.get('write',{}).get(model,{})
for rel, content in w.get('files',{}).items():
    p=os.path.join(cwd, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if isinstance(content, str) and content.startswith('base64:'):
        import base64
        open(p,'wb').write(base64.b64decode(content.split(':',1)[1]))
    else:
        open(p,'w').write(content)
for rel in w.get('remove',[]):
    try: os.remove(os.path.join(cwd, rel))
    except FileNotFoundError: pass
msg=w.get('stdout','')
err=w.get('stderr','')
rc=int(w.get('rc',0))
if msg: print(msg, flush=True)
if err: print(err, file=sys.stderr, flush=True)
import time
time.sleep(w.get('sleep', 0))
raise SystemExit(rc)
PY
"""
        body = body.replace('__CALLS__', str(self.calls)).replace('__BEHAVIOR__', str(self.behavior))
        self.write_stub(body)

    def invoke(self, command='write', *extra):
        env = dict(os.environ, PATH=str(self.bin) + ':/usr/bin:/bin')
        args = ['sh', str(self.pkg / 'ocdev-writer'), command, '--profile', 'box',
                '--artifacts-parent', str(self.base), '--cwd', str(self.repo)]
        if command == 'write':
            sha = subprocess.check_output(['git', '-C', str(self.repo), 'rev-parse', 'HEAD']).decode().strip()
            args += ['--prompt', str(self.prompt), '--job', 'fixture', '--sha', sha]
        result = subprocess.run(args + list(extra), env=env, capture_output=True, text=True, timeout=12)
        directory = next((Path(line.split('=', 1)[1]) for line in result.stdout.splitlines()
                          if line.startswith('artifacts=')), None)
        return result, directory

    def read_calls(self):
        if not self.calls.exists():
            return []
        return [l for l in self.calls.read_text().splitlines() if l]


class WriterRetryTests(RetryFixture):
    def test_capacity_then_success_advances_and_preserves_artifacts(self):
        catalog = ['opencode/hy4-flash-free', 'opencode/subq-savant-1.4-free', 'opencode/big-pickle']
        self.set_behavior({
            'catalog': catalog,
            'write': {
                'opencode/hy4-flash-free': {
                    'rc': 1,
                    'stderr': 'HTTP 429 free usage exceeded rate limit',
                    'files': {'tracked.txt': 'partial-from-first\n'},
                },
                'opencode/subq-savant-1.4-free': {
                    'rc': 0,
                    'stdout': '{"type":"text","part":{"type":"text","text":"ok"}}',
                    'files': {'tracked.txt': 'after-second\n'},
                },
            },
        })
        self.install_stateful_stub()
        r, d = self.invoke()
        self.assertEqual(r.returncode, 0, (r.stdout, r.stderr))
        meta = json.loads((d / 'result.json').read_text())
        self.assertTrue(meta['code_written'])
        self.assertEqual(meta['selected'], 'opencode/hy4-flash-free')
        self.assertEqual(meta['selected_written'], 'opencode/subq-savant-1.4-free')
        attempts = meta['attempts']
        self.assertEqual(len(attempts), 2)
        self.assertEqual(attempts[0]['model'], 'opencode/hy4-flash-free')
        self.assertTrue(is_capacity_failure(attempts[0]['failureClass']))
        self.assertGreater(attempts[0]['patchBytes'], 0)
        self.assertTrue((d / attempts[0]['patchArtifact']).is_file())
        self.assertEqual(attempts[1]['model'], 'opencode/subq-savant-1.4-free')
        self.assertEqual(attempts[1]['failureClass'], 'ok')
        self.assertTrue((d / attempts[1]['patchArtifact']).is_file())
        latest = (d / 'latest.patch').read_bytes()
        self.assertIn(b'after-second', latest)
        self.assertNotIn(b'partial-from-first', latest)
        self.assertEqual((self.repo / 'tracked.txt').read_text(), 'after-second\n')
        calls = self.read_calls()
        self.assertIn('opencode/hy4-flash-free', calls)
        self.assertIn('opencode/subq-savant-1.4-free', calls)

    def test_non_capacity_failure_stops_chain(self):
        catalog = ['opencode/hy4-flash-free', 'opencode/subq-savant-1.4-free']
        self.set_behavior({
            'catalog': catalog,
            'write': {
                'opencode/hy4-flash-free': {
                    'rc': 2,
                    'stderr': 'internal error',
                    'files': {'tracked.txt': 'partial\n'},
                },
                'opencode/subq-savant-1.4-free': {
                    'rc': 0,
                    'files': {'tracked.txt': 'should-not-run\n'},
                },
            },
        })
        self.install_stateful_stub()
        r, d = self.invoke()
        self.assertEqual(r.returncode, 1, (r.stdout, r.stderr))
        meta = json.loads((d / 'result.json').read_text())
        self.assertFalse(meta['code_written'])
        attempts = meta['attempts']
        self.assertEqual(len(attempts), 1)
        self.assertEqual(attempts[0]['failureClass'], 'nonzero-exit')
        self.assertIn(b'partial', (d / 'latest.patch').read_bytes())
        self.assertEqual(meta['attempts'][-1]['model'], 'opencode/hy4-flash-free')
        # second model was not used for a write attempt
        self.assertEqual([a['model'] for a in attempts], ['opencode/hy4-flash-free'])

    def test_missing_catalog_skipped_but_later_probe_failures_remain_candidates(self):
        catalog = ['opencode/subq-savant-1.4-free', 'opencode/big-pickle']
        self.set_behavior({
            'catalog': catalog,
            'probe': {
                'opencode/subq-savant-1.4-free': {'rc': 0, 'stdout': '{"type":"text","part":{"type":"text","text":"KOD_PROBE_OK"}}'},
                'opencode/big-pickle': {'rc': 0, 'stdout': '{"type":"text","part":{"type":"text","text":"NOPE"}}'},
            },
            'write': {
                'opencode/subq-savant-1.4-free': {'rc': 1, 'stderr': 'quota exceeded', 'files': {'tracked.txt': 'p1\n'}},
                'opencode/big-pickle': {'rc': 0, 'files': {'tracked.txt': 'p2\n'}},
            },
        })
        self.install_stateful_stub()
        r, d = self.invoke()
        self.assertEqual(r.returncode, 0, (r.stdout, r.stderr))
        meta = json.loads((d / 'result.json').read_text())
        self.assertEqual(meta['selected'], 'opencode/subq-savant-1.4-free')
        self.assertEqual(meta['selected_written'], 'opencode/big-pickle')
        self.assertEqual([a['model'] for a in meta['attempts']], ['opencode/subq-savant-1.4-free', 'opencode/big-pickle'])
        self.assertNotIn('opencode/hy4-flash-free', [a['model'] for a in meta['attempts']])

    def test_box_handoff_files_excluded_from_patch_status_and_left_on_disk(self):
        catalog = ['opencode/hy4-flash-free']
        self.set_behavior({
            'catalog': catalog,
            'write': {
                'opencode/hy4-flash-free': {
                    'rc': 0,
                    'files': {
                        'tracked.txt': 'after\n',
                        'WRITER-RESULT.json': '{"fake":true}\n',
                        'nested/WRITER-REQUEST.json': '{"nested":true}\n',
                    },
                },
            },
        })
        self.install_stateful_stub()
        r, d = self.invoke()
        self.assertEqual(r.returncode, 0, (r.stdout, r.stderr))
        meta = json.loads((d / 'result.json').read_text())
        self.assertTrue(meta['code_written'])
        patch = (d / 'latest.patch').read_bytes()
        self.assertIn(b'tracked.txt', patch)
        self.assertNotIn(b'WRITER-RESULT.json', patch)
        self.assertNotIn(b'WRITER-REQUEST.json', patch)
        status = (d / 'status-after.txt').read_text()
        self.assertNotIn('WRITER-RESULT.json', status)
        self.assertNotIn('WRITER-REQUEST.json', status)
        self.assertTrue((self.repo / 'WRITER-RESULT.json').is_file())
        self.assertTrue((self.repo / 'nested' / 'WRITER-REQUEST.json').is_file())
        excluded = meta['attempts'][0]['excludedHandoffFiles']
        self.assertIn('WRITER-RESULT.json', excluded)
        self.assertTrue(any(p.endswith('WRITER-REQUEST.json') for p in excluded))

    def test_no_probe_ok_means_no_write(self):
        catalog = ['opencode/hy4-flash-free', 'opencode/subq-savant-1.4-free']
        self.set_behavior({
            'catalog': catalog,
            'probe': {
                'opencode/hy4-flash-free': {'rc': 1, 'stdout': 'no', 'stderr': 'x'},
                'opencode/subq-savant-1.4-free': {'rc': 1, 'stdout': 'no', 'stderr': 'y'},
            },
            'write': {
                'opencode/hy4-flash-free': {'rc': 0, 'files': {'tracked.txt': 'BAD\n'}},
            },
        })
        self.install_stateful_stub()
        r, d = self.invoke()
        self.assertEqual(r.returncode, 1)
        meta = json.loads((d / 'result.json').read_text())
        self.assertIsNone(meta['selected'])
        self.assertNotIn('attempts', meta)
        self.assertEqual((self.repo / 'tracked.txt').read_text(), 'before\n')


    def test_several_capacity_failures_then_success(self):
        models = ['opencode/hy4-flash-free', 'opencode/subq-savant-1.4-free', 'opencode/big-pickle']
        self.set_behavior({'catalog': models, 'write': {
            models[0]: {'rc': 1, 'stderr': 'HTTP 429', 'files': {'first.txt': 'first\n'}},
            models[1]: {'rc': 1, 'stderr': 'provider overloaded', 'files': {'second.txt': 'second\n'}},
            models[2]: {'files': {'tracked.txt': 'accepted\n'}}}})
        self.install_stateful_stub()
        result, directory = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        meta = json.loads((directory / 'result.json').read_text())
        self.assertEqual([a['model'] for a in meta['attempts']], models)
        self.assertEqual((self.repo / 'tracked.txt').read_text(), 'accepted\n')
        self.assertFalse((self.repo / 'first.txt').exists())
        self.assertFalse((self.repo / 'second.txt').exists())
        self.assertIn(b'first', (directory / meta['attempts'][0]['patchArtifact']).read_bytes())
        self.assertIn(b'second', (directory / meta['attempts'][1]['patchArtifact']).read_bytes())

    def test_all_capacity_failures_retain_earlier_partial_after_empty(self):
        models = ['opencode/hy4-flash-free', 'opencode/subq-savant-1.4-free', 'opencode/big-pickle']
        self.set_behavior({'catalog': models, 'write': {
            models[0]: {'rc': 1, 'stderr': 'HTTP 429', 'files': {'partial.bin': 'base64:AAECAw=='}},
            models[1]: {'rc': 1, 'stderr': 'quota exceeded'},
            models[2]: {'rc': 1, 'stderr': 'at capacity'}}})
        self.install_stateful_stub()
        result, directory = self.invoke()
        self.assertEqual(result.returncode, 1)
        meta = json.loads((directory / 'result.json').read_text())
        self.assertEqual([a['model'] for a in meta['attempts']], models)
        first = directory / meta['attempts'][0]['patchArtifact']
        self.assertGreater(first.stat().st_size, 0)
        self.assertEqual((directory / 'latest.patch').read_bytes(), first.read_bytes())
        self.assertEqual(meta['attempts'][1]['patchBytes'], 0)
        self.assertEqual(meta['attempts'][2]['patchBytes'], 0)

    def test_zero_exit_capacity_event_without_patch_falls_through(self):
        models = ['opencode/hy4-flash-free', 'opencode/subq-savant-1.4-free']
        self.set_behavior({'catalog': models, 'write': {
            models[0]: {'stdout': '{"type":"error","error":{"message":"HTTP 429"}}'},
            models[1]: {'files': {'tracked.txt': 'success\n'}}}})
        self.install_stateful_stub()
        result, directory = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        meta = json.loads((directory / 'result.json').read_text())
        self.assertEqual(meta['selected_written'], models[1])

    def test_later_timeout_preserves_earlier_and_current_patches(self):
        models = ['opencode/hy4-flash-free', 'opencode/subq-savant-1.4-free']
        self.set_behavior({'catalog': models, 'write': {
            models[0]: {'rc': 1, 'stderr': 'HTTP 429', 'files': {'first.txt': 'first\n'}},
            models[1]: {'sleep': 5, 'files': {'second.txt': 'second\n'}}}})
        self.install_stateful_stub()
        result, directory = self.invoke()
        self.assertEqual(result.returncode, 1)
        meta = json.loads((directory / 'result.json').read_text())
        self.assertEqual(len(meta['attempts']), 2)
        self.assertEqual(meta['attempts'][1]['failureClass'], 'timeout')
        self.assertIn(b'first', (directory / meta['attempts'][0]['patchArtifact']).read_bytes())
        self.assertIn(b'second', (directory / meta['attempts'][1]['patchArtifact']).read_bytes())
        self.assertIn(b'second', (directory / 'latest.patch').read_bytes())

    def test_tracked_staged_and_quoted_handoff_files_excluded(self):
        # Guard both tracked changes and nested C-quoted names, without deleting.
        for name in ['WRITER-RESULT.json', 'odd\tname/WRITER-REQUEST.json']:
            path = self.repo / name
            path.parent.mkdir(exist_ok=True)
            path.write_text('before')
        self.git('add', '.')
        self.git('commit', '-qm', 'guard fixture')
        model = 'opencode/hy4-flash-free'
        self.set_behavior({'catalog': [model], 'write': {model: {'files': {
            'tracked.txt': 'after\n', 'WRITER-RESULT.json': 'model-result',
            'odd\tname/WRITER-REQUEST.json': 'model-request'}}}})
        self.install_stateful_stub()
        result, directory = self.invoke()
        self.assertEqual(result.returncode, 0)
        patch = (directory / 'latest.patch').read_bytes()
        self.assertNotIn(b'WRITER-', patch)
        self.assertNotIn('WRITER-', (directory / 'status-after.txt').read_text())
        self.assertEqual((self.repo / 'WRITER-RESULT.json').read_text(), 'model-result')



class PolicyTests(unittest.TestCase):
    def test_capacity_classifier_phrases_and_precedence(self):
        cases = [
            (b'HTTP 429 too many', b'', 'capacity-429'),
            (b'', b'free usage exceeded', 'capacity-usage-exceeded'),
            (b'rate limit reached', b'', 'capacity-rate-limit'),
            (b'quota exceeded', b'', 'capacity-quota'),
            (b'model at capacity', b'', 'capacity-at-capacity'),
            (b'provider overloaded', b'', 'capacity-overloaded'),
            (b'provider returned 503', b'', 'capacity-provider-503'),
        ]
        for out, err, expected in cases:
            with self.subTest(expected=expected):
                cls = classify_failure(reason='exit', exit_code=1, stdout_bytes=out, stderr_bytes=err)
                self.assertEqual(cls, expected)
                self.assertTrue(is_capacity_failure(cls))
        cls = classify_failure(reason='timeout', exit_code=124, stdout_bytes=b'429 rate limit')
        self.assertEqual(cls, 'timeout')
        self.assertFalse(is_capacity_failure(cls))
        cls = classify_failure(reason='exit', exit_code=0, stdout_bytes=b'', stderr_bytes=b'',
                               collection_ok=False, patch_valid=True, patch_empty=False)
        self.assertEqual(cls, 'collection-failed')
        event = b'{"type":"error","error":{"message":"rate limit"}}\n'
        cls = classify_failure(reason='exit', exit_code=0, stdout_bytes=event, stderr_bytes=b'',
                               collection_ok=True, patch_valid=True, patch_empty=False)
        self.assertTrue(is_capacity_failure(cls))
        event = b'{"type":"error","error":{"message":"boom"}}\n'
        cls = classify_failure(reason='exit', exit_code=0, stdout_bytes=event, stderr_bytes=b'',
                               collection_ok=True, patch_valid=True, patch_empty=False)
        self.assertEqual(cls, 'error-event')
        cls = classify_failure(reason='exit', exit_code=0, stdout_bytes=b'', stderr_bytes=b'',
                               collection_ok=True, patch_valid=True, patch_empty=False)
        self.assertEqual(cls, 'ok')

    def test_literal_diff_content_is_preserved(self):
        patch = (b'diff --git a/normal.txt b/normal.txt\n'
                 b'--- a/normal.txt\n+++ b/normal.txt\n@@ -0,0 +1 @@\n'
                 b'+diff --git a/WRITER-RESULT.json b/WRITER-RESULT.json\n')
        self.assertEqual(filter_patch_bytes(patch), (patch, []))

    def test_hunk_content_resembling_file_header_is_preserved(self):
        patch = (b'diff --git a/normal.txt b/normal.txt\n'
                 b'--- a/normal.txt\n+++ b/normal.txt\n@@ -0,0 +1 @@\n'
                 b'+++ b/WRITER-RESULT.json\n')
        self.assertEqual(filter_patch_bytes(patch), (patch, []))

    def test_quoted_binary_guard_section_is_excluded(self):
        patch = (b'diff --git "a/odd\\tname/WRITER-RESULT.json" "b/odd\\tname/WRITER-RESULT.json"\n'
                 b'new file mode 100644\nGIT binary patch\nliteral 4\nLc${NkU|;|M00aO5\n\n')
        filtered, excluded = filter_patch_bytes(patch)
        self.assertEqual(filtered, b'')
        self.assertTrue(excluded)

    def test_quoted_arrow_directory_status_guard(self):
        raw = b'?? "foo -> bar/WRITER-RESULT.json"\n'
        self.assertEqual(filter_status_bytes(raw), (b'', ['foo -> bar/WRITER-RESULT.json']))

    def test_external_signal_never_falls_through(self):
        self.assertEqual(classify_failure(exit_code=-9, stdout_bytes=b'HTTP 429'), 'signal')

    def test_patch_and_status_filtering(self):
        status = b' M tracked.txt\n?? WRITER-RESULT.json\n?? nested/WRITER-REQUEST.json\n'
        filtered, excluded = filter_status_bytes(status)
        self.assertIn(b'tracked.txt', filtered)
        self.assertNotIn(b'WRITER-RESULT.json', filtered)
        self.assertIn('WRITER-RESULT.json', excluded)
        self.assertIn('nested/WRITER-REQUEST.json', excluded)
        patch = (b'diff --git a/tracked.txt b/tracked.txt\n'
                 b'--- a/tracked.txt\n+++ b/tracked.txt\n@@ -1 +1 @@\n-before\n+after\n'
                 b'diff --git a/WRITER-RESULT.json b/WRITER-RESULT.json\n'
                 b'new file mode 100644\n--- /dev/null\n+++ b/WRITER-RESULT.json\n@@ -0,0 +1 @@\n+{}\n')
        filtered_patch, ex = filter_patch_bytes(patch)
        self.assertIn(b'tracked.txt', filtered_patch)
        self.assertNotIn(b'WRITER-RESULT.json', filtered_patch)
        self.assertTrue(any('WRITER-RESULT.json' in x for x in ex))


if __name__ == '__main__':
    unittest.main()
