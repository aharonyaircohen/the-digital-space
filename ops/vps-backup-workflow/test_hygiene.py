"""Hygiene regressions for the KOD-96 VPS backup/docs work.

Two independent guarantees live here:

1. The retired full-tree QA snapshot/copy mechanism must not reappear anywhere
   in repository operational instructions (code, docs, shell or CI). The
   prohibited tokens are assembled from fragments at runtime, so this file
   never matches itself when the repository is scanned.
2. The unchanged backup-pull gate snapshot is exercised through a fixture copy
   only: real /srv paths are rewritten inside a scratch directory and the
   backup-window clock is pinned to a fixed permitted value. No live backup,
   SSH, Mac or /srv data is involved.
"""

import hashlib
import os
import pathlib
import shlex
import subprocess
import tempfile
import unittest


HERE = pathlib.Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]

# Text-like operational instruction files; large generated lockfiles and
# dependency trees are neither instructions nor candidates for this scan.
TEXT_SUFFIXES = frozenset({'.md', '.sh', '.cjs', '.mjs', '.py', '.yml', '.yaml', '.txt'})
SKIP_DIRS = frozenset({'.git', 'node_modules', '.next'})
SKIP_NAMES = frozenset({'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'})
MAX_SCAN_BYTES = 2 * 1024 * 1024


class QaFullTreeCopyScanTests(unittest.TestCase):
    """Fail if the retired whole-QA-directory copy recipe is reintroduced."""

    def forbidden_phrases(self):
        """Build the prohibited strings without spelling them in this source."""
        qa = 'q' + 'a'
        dot = chr(46)
        return (
            qa + dot + 'backup',                       # retired snapshot dir name
            'cp -a /srv/ops/' + qa,                     # recursive tree copy, bare
            'cp -a "/srv/ops/' + qa,                    # recursive tree copy, double quoted
            "cp -a '/srv/ops/" + qa,                    # recursive tree copy, single quoted
        )

    def instruction_files(self):
        for path in REPO_ROOT.rglob('*'):
            if not path.is_file():
                continue
            if any(part in SKIP_DIRS for part in path.relative_to(REPO_ROOT).parts):
                continue
            if path.name in SKIP_NAMES or path.suffix not in TEXT_SUFFIXES:
                continue
            try:
                if path.stat().st_size > MAX_SCAN_BYTES:
                    continue
            except OSError:
                continue
            yield path

    def hits_in(self, text):
        return [phrase for phrase in self.forbidden_phrases() if phrase in text]

    def test_no_retired_copy_mechanism_in_operational_instructions(self):
        hits = []
        for path in self.instruction_files():
            try:
                text = path.read_text(encoding='utf-8')
            except (OSError, UnicodeDecodeError):
                continue
            for phrase in self.hits_in(text):
                hits.append((str(path.relative_to(REPO_ROOT)), phrase))
        self.assertEqual(hits, [], 'retired QA full-tree copy mechanism reappeared: ' + repr(hits))

    def test_scanner_detects_the_assembled_pattern(self):
        # Prove the scan is not vacuous: a synthetic instruction containing the
        # assembled command is flagged, while a per-file copy is not.
        qa = 'q' + 'a'
        recipe = 'cp -a /srv/ops/' + qa + ' "/srv/ops/' + qa + chr(46) + 'backup"'
        self.assertTrue(self.hits_in(recipe))
        self.assertEqual(self.hits_in('cp ops/qa/post-deploy-qa.cjs /srv/ops/qa/'), [])


class VpsGateContractTests(unittest.TestCase):
    """Gate snapshot, transformed only inside a scratch fixture (never /srv)."""

    def fixture(self, root):
        downloads = root / 'downloads'; downloads.mkdir(parents=True, exist_ok=True)
        metadata = root / 'metadata'; metadata.mkdir(parents=True, exist_ok=True)
        gate_dir = root / 'gate-home'; gate_dir.mkdir(parents=True, exist_ok=True)
        text = (HERE / 'backup-pull-gate.sh').read_text()
        text = text.replace('DOWNLOADS=/srv/vps-backups/downloads',
                            'DOWNLOADS=' + shlex.quote(str(downloads)))
        text = text.replace('METADATA=/srv/vps-backups/metadata',
                            'METADATA=' + shlex.quote(str(metadata)))
        text = text.replace('local log=/srv/ops/logs/backup-pull-gate.log',
                            'local log=' + shlex.quote(str(root / 'gate.log')))
        text = text.replace('[[ -d /srv/ops/logs ]] || mkdir -m 0700 /srv/ops/logs || return 0',
                            '[[ -d ' + shlex.quote(str(gate_dir)) + ' ]] || mkdir -m 0700 '
                            + shlex.quote(str(gate_dir)) + ' || return 0')
        # Fixtures run unprivileged; the best-effort log must stay writable.
        text = text.replace('chown root:root "$log" || return 0',
                            'chown root:root "$log" 2>/dev/null || :')
        # Pin the window clock to a permitted time unless a test overrides it.
        text = text.replace('hm=$(TZ=Asia/Jerusalem date +%H%M)',
                            'hm=${FIXTURE_HM:-1000}')
        gate = root / 'gate.sh'; gate.write_text(text); gate.chmod(0o700)
        return gate, downloads, metadata, root / 'gate.log'

    def call(self, gate, command, **env):
        scope = os.environ.copy()
        scope['SSH_ORIGINAL_COMMAND'] = command
        scope.update({key: str(value) for key, value in env.items()})
        return subprocess.run(['bash', str(gate)], capture_output=True, env=scope, timeout=10)

    def test_list_reports_only_valid_regular_tars(self):
        with tempfile.TemporaryDirectory() as td:
            gate, downloads, _metadata, _log = self.fixture(pathlib.Path(td))
            names = ['vps-full-20261208T161328Z.tar', 'vps-full-20261207T030000Z.tar']
            for name in names:
                (downloads / name).write_bytes(b'tar-' + name.encode())
            (downloads / 'vps-full-bad.tar').write_bytes(b'skip')
            (downloads / 'vps-full-20261206T010000Z.tar').symlink_to(downloads / names[0])
            result = self.call(gate, 'list')
            self.assertEqual(result.returncode, 0, result.stderr.decode())
            lines = result.stdout.decode().splitlines()
            self.assertEqual(len(lines), 2)
            for line in lines:
                self.assertTrue(any(line.startswith(name + ' ') for name in names), line)

    def test_sha256_requires_a_matching_sidecar(self):
        with tempfile.TemporaryDirectory() as td:
            gate, _downloads, metadata, _log = self.fixture(pathlib.Path(td))
            name = 'vps-full-20261208T161328Z.tar'
            digest = hashlib.sha256(b'payload').hexdigest()
            (metadata / (name + '.sha256')).write_text(digest + '  ' + name + '\n')
            good = self.call(gate, 'sha256 ' + name)
            self.assertEqual(good.returncode, 0, good.stderr.decode())
            self.assertEqual(good.stdout.decode(), digest + '  ' + name + '\n')
            (metadata / (name + '.sha256')).write_text(digest + '  other.tar\n')
            self.assertNotEqual(self.call(gate, 'sha256 ' + name).returncode, 0)

    def test_send_streams_exact_offset_and_refuses_traversal(self):
        with tempfile.TemporaryDirectory() as td:
            gate, downloads, _metadata, _log = self.fixture(pathlib.Path(td))
            name = 'vps-full-20261208T161328Z.tar'
            payload = b'0123456789'; (downloads / name).write_bytes(payload)
            self.assertEqual(self.call(gate, 'send ' + name + ' 4').stdout, payload[4:])
            self.assertEqual(self.call(gate, 'send ' + name).stdout, payload)
            for command in ('send ../escape.tar', 'send vps-full-bad.tar',
                            'send ' + name + ' 99'):
                self.assertNotEqual(self.call(gate, command).returncode, 0, command)
            link = downloads / 'vps-full-20261206T010000Z.tar'
            link.symlink_to(downloads / name)
            self.assertNotEqual(self.call(gate, 'send ' + link.name).returncode, 0)

    def test_delete_confirms_verified_path_and_preserves_tar_on_refusal(self):
        with tempfile.TemporaryDirectory() as td:
            gate, downloads, _metadata, log = self.fixture(pathlib.Path(td))
            first = 'vps-full-20261208T161328Z.tar'
            second = 'vps-full-20261207T030000Z.tar'
            for name in (first, second):
                (downloads / name).write_bytes(b'tar-' + name.encode())
            ok = self.call(gate, 'delete ' + first, FIXTURE_HM='1000')
            self.assertEqual(ok.returncode, 0, ok.stderr.decode())
            self.assertIn('deleted', ok.stderr.decode())
            self.assertFalse((downloads / first).exists())
            self.assertTrue((downloads / second).exists())
            absent = self.call(gate, 'delete vps-full-20000101T000000Z.tar', FIXTURE_HM='1000')
            self.assertEqual(absent.returncode, 0, absent.stderr.decode())
            self.assertIn('already-absent', absent.stderr.decode())
            # A pinned in-window time refuses and must keep the tar intact.
            refused = self.call(gate, 'delete ' + second, FIXTURE_HM='0400')
            self.assertNotEqual(refused.returncode, 0)
            self.assertIn('backup window', refused.stderr.decode())
            self.assertTrue((downloads / second).exists(), 'refused delete must preserve the tar')
            for command in ('delete ../escape.tar', 'delete vps-full-bad.tar',
                            'delete ' + second + ' extra'):
                self.assertNotEqual(self.call(gate, command, FIXTURE_HM='1000').returncode, 0,
                                    command)
            self.assertTrue((downloads / second).exists())
            self.assertIn('deleted', log.read_text())

    def test_gate_never_attests_a_remote_checksum_itself(self):
        text = (HERE / 'backup-pull-gate.sh').read_text()
        delete_branch = text.split('  delete)', 1)[1].split('  *)', 1)[0]
        self.assertNotIn('sha256', delete_branch.lower())
        self.assertNotIn('sidecar', delete_branch.lower())
        self.assertIn('rm -f --', delete_branch)


if __name__ == '__main__':
    unittest.main()
