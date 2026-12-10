#!/usr/bin/env python3
"""Offline protocol and real local bare-Git gates; fixtures are retained."""
import copy
import datetime as dt
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'p3'))
import handoff as h


class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix='kod-p3-handoff-'))
        self.job = self.root / 'kod-fixture'
        self.job.mkdir(mode=0o700)
        self.root_patch = patch.object(h, 'JOB_ROOT', self.root)
        self.root_patch.start()
        self.addCleanup(self.root_patch.stop)
        (self.job / 'prompt.txt').write_text('Synthetic prompt')
        now = dt.datetime.now(dt.timezone.utc)
        self.req = dict(schemaVersion=1, job='fixture', branch='kody/fixture',
                        baseSha='a'*40, promptFile=str(self.job / 'prompt.txt'),
                        allowedPaths=['allowed/'], createdAt=h.timestamp(now),
                        deadline=h.timestamp(now + dt.timedelta(minutes=45)),
                        attempts=[dict(profile='ocdev', model='opencode/big-pickle', failure='limit-429')])

    def returned(self, **kwargs):
        return dict(schemaVersion=1, job='fixture', branch='kody/fixture', status='ok',
                    headSha='b'*40, finishedAt=h.timestamp(dt.datetime.now(dt.timezone.utc)), **kwargs)

    def publish_result(self, value):
        temporary = self.job / 'result.tmp'
        temporary.write_text(json.dumps(value))
        temporary.replace(self.job / h.RESULT)

    def test_request_schema_invalid_classes(self):
        self.assertEqual(h.request(self.req, self.job), self.req)
        invalid = [('schemaVersion', True), ('schemaVersion', 2), ('job', 'other'),
                   ('job', '../fixture'), ('branch', 'develop'), ('branch', 'kody/x..y'),
                   ('branch', 'kody/x.lock'), ('branch', 'kody/.x'), ('baseSha', 'bad'),
                   ('promptFile', '/etc/passwd'), ('promptFile', str(self.job / '../prompt.txt')),
                   ('promptFile', str(self.job / 'missing')), ('allowedPaths', []),
                   ('allowedPaths', ['../x']), ('allowedPaths', ['/x']),
                   ('allowedPaths', ['a\\b']), ('allowedPaths', ['a//b']),
                   ('allowedPaths', ['a/./b']), ('allowedPaths', ['.git/config']),
                   ('allowedPaths', ['a\nb']), ('allowedPaths', ['x']*129),
                   ('deadline', '2026-01-01'), ('deadline', '2026-01-01T00:00:00+00:00'),
                   ('createdAt', '2099-01-01T00:00:00Z'), ('attempts', []),
                   ('attempts', [dict(profile='box', model='x', failure='failed')]),
                   ('attempts', [dict(profile='ocdev', model='x', failure='failed')]),
                   ('attempts', [dict(profile='ocdev', model='opencode/x', failure='raw secret output')]),
                   ('attempts', [dict(profile='ocdev', model='opencode/x', failure='x', extra=1)])]
        for key, value in invalid:
            with self.subTest(key=key, value=value), self.assertRaises((ValueError, OSError)):
                h.request(dict(self.req, **{key:value}), self.job)
        for value in (dict(self.req, extra=1), {k:v for k,v in self.req.items() if k != 'branch'}):
            with self.assertRaises(ValueError):
                h.request(value, self.job)
        with self.assertRaises(ValueError):
            h.decode(b'{"a":1,"a":2}')
        with self.assertRaises(ValueError):
            h.decode(b' ' * (h.MAX_BYTES+1))

    def test_symlink_special_and_large_prompt(self):
        original = self.job / 'prompt.txt'
        link = self.job / 'link'
        link.symlink_to(original)
        fifo = self.job / 'fifo'
        os.mkfifo(fifo)
        big = self.job / 'big'
        big.write_bytes(b'x'*(120*1024+1))
        folder = self.job / 'folder'
        folder.mkdir()
        parent_link = self.job / 'parent-link'
        parent_link.symlink_to(folder)
        (folder / 'p').write_text('x')
        for path in (link, fifo, big, folder, parent_link / 'p'):
            with self.subTest(path=path), self.assertRaises((OSError, ValueError)):
                h.request(dict(self.req, promptFile=str(path)), self.job)

    def test_atomic_write_mode_refusal_and_new_round_archives(self):
        events = []
        real_replace, real_sync = os.replace, os.fsync
        def replace(*args, **kwargs):
            self.assertFalse((self.job / h.REQUEST).exists())
            events.append('replace')
            return real_replace(*args, **kwargs)
        def sync(fd):
            events.append('sync')
            return real_sync(fd)
        with patch.object(h.os, 'replace', side_effect=replace), patch.object(h.os, 'fsync', side_effect=sync):
            h.write_request(self.job, self.req)
        self.assertEqual(events, ['sync', 'replace', 'sync'])
        target = self.job / h.REQUEST
        self.assertEqual(target.stat().st_mode & 0o777, 0o640)
        before = target.read_bytes()
        with self.assertRaises(ValueError):
            h.write_request(self.job, self.req)
        self.assertEqual(target.read_bytes(), before)
        self.publish_result(self.returned())
        changed = dict(self.req, branch='kody/round2')
        h.write_request(self.job, changed, new_round=True)
        self.assertEqual(h.load_request(self.job), changed)
        self.assertFalse((self.job / h.RESULT).exists())
        self.assertEqual(len(list(self.job.glob('.writer-request-*.json'))), 1)
        self.assertEqual(len(list(self.job.glob('.writer-result-*.json'))), 1)

    def test_atomic_failure_preserves_existing_request_and_result(self):
        h.write_request(self.job, self.req)
        self.publish_result(self.returned())
        before = {name:(self.job / name).read_bytes() for name in (h.REQUEST, h.RESULT)}
        # Fail before publication, on rename, and after the new request replaces
        # the old one. Every failure must preserve the previous usable pair.
        real_sync = os.fsync
        for stage in ('staging', 'replace', 'directory-sync'):
            with self.subTest(stage=stage):
                def sync(fd):
                    import stat
                    directory = stat.S_ISDIR(os.fstat(fd).st_mode)
                    if stage == 'staging' or stage == 'directory-sync' and directory:
                        raise OSError('injected sync failure')
                    return real_sync(fd)
                replace = patch.object(h.os, 'replace', side_effect=OSError('injected rename')) if stage == 'replace' else patch.object(h.os, 'fsync', side_effect=sync)
                with replace, self.assertRaises(OSError):
                    h.write_request(self.job, dict(self.req, branch='kody/new'), new_round=True)
                for name, raw in before.items():
                    self.assertEqual((self.job / name).read_bytes(), raw)
                self.assertEqual(h.wait(self.job, 0), 0)

    def test_result_schema_ok_failed_invalid(self):
        good = self.returned(writer=dict(environment='box', profile='box', model='opencode/big-pickle'), patchBytes=4)
        h.result(good, self.req)
        failed = dict(good, status='failed', reason='all-models-failed')
        failed.pop('headSha')
        h.result(failed, self.req)
        for value in (dict(good, extra=1), dict(good, job='wrong'), dict(good, branch='kody/other'),
                      dict(good, status='unknown'), dict(good, headSha='bad'), dict(good, patchBytes=True),
                      dict(good, patchBytes=-1), dict(good, reason='x'*97), dict(good, reason='secret text'),
                      dict(good, writer=dict(environment='vps', profile='x', model='x')),
                      dict(good, finishedAt='2099-01-01T00:00:00Z'),
                      {k:v for k,v in good.items() if k != 'headSha'},
                      {k:v for k,v in failed.items() if k != 'reason'}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                h.result(value, self.req)

    def test_wait_no_request_timeout_no_busy_loop_and_deadline(self):
        self.assertEqual(h.wait(self.job, 0), 11)
        h.write_request(self.job, self.req)
        sleeps = []
        def sleep(seconds):
            sleeps.append(seconds)
            time.sleep(seconds)
        start = time.monotonic()
        self.assertEqual(h.wait(self.job, 0.12, sleep=sleep), 10)
        self.assertLess(time.monotonic()-start, 1)
        self.assertEqual(len(sleeps), 1)
        expired = dict(self.req, createdAt='2020-01-01T00:00:00Z', deadline='2020-01-01T00:01:00Z')
        h.write_request(self.job, expired, new_round=True)
        self.assertEqual(h.wait(self.job, 100, sleep=lambda _:self.fail('expired must not sleep')), 10)

    def test_wait_arriving_result_failed_mismatch_invalid(self):
        h.write_request(self.job, self.req)
        worker = threading.Thread(target=lambda:(time.sleep(.04), self.publish_result(self.returned())))
        worker.start()
        self.assertEqual(h.wait(self.job, 1, poll_seconds=.06), 0)
        worker.join()
        self.publish_result(dict(self.returned(), status='failed', reason='all-models-failed'))
        self.assertEqual(h.wait(self.job, 0), 0)  # valid failed result != successful writer
        self.publish_result(dict(self.returned(), branch='kody/wrong'))
        self.assertEqual(h.wait(self.job, 0), 12)
        (self.job / h.RESULT).write_text('not json')
        self.assertEqual(h.wait(self.job, 0), 12)
        (self.job / h.REQUEST).write_text('{}')
        self.assertEqual(h.wait(self.job, 0), 12)

    def test_nested_worktree_result_is_ignored_and_work_job_dir_rejected(self):
        # Valid request lives only at top-level job dir.
        h.write_request(self.job, self.req)
        nested = self.job / 'work'
        nested.mkdir()
        (nested / h.RESULT).write_text(json.dumps(self.returned()))
        # wait() must not read nested work/WRITER-RESULT.json.
        self.assertEqual(h.wait(self.job, 0), 10)
        # verify() must not read nested work/WRITER-RESULT.json.
        with self.assertRaises((ValueError, OSError)):
            h.verify(self.job, self.root / 'not-a-repo')
        # Supplying work as --job-dir is rejected (not pinned top-level job dir).
        # Even if a request is placed there, schema/pinning rejects it.
        nested_req = dict(self.req, promptFile=str((nested / 'prompt.txt').resolve()))
        (nested / 'prompt.txt').write_text('x')
        (nested / h.REQUEST).write_text(json.dumps(nested_req))
        with self.assertRaises(ValueError):
            h.load_request(nested)
        self.assertNotEqual(h.wait(nested, 0), 0)
        # Malformed top-level JSON remains rejected even if nested is valid.
        (self.job / h.RESULT).write_text('{bad')
        self.assertEqual(h.wait(self.job, 0), 12)

    def git(self, *args, cwd=None):
        return subprocess.check_output(['git', *args], cwd=cwd or self.repo, stderr=subprocess.DEVNULL).decode().strip()

    def setup_git(self):
        self.repo = self.root / 'repo'
        self.git('init', '-q', '-b', 'develop', str(self.repo), cwd=self.root)
        self.git('config', 'user.name', 'Fixture')
        self.git('config', 'user.email', 'fixture@example.invalid')
        (self.repo / 'allowed').mkdir()
        (self.repo / 'allowed/file').write_text('base')
        self.git('add', '.')
        self.git('commit', '-qm', 'base')
        self.req['baseSha'] = self.git('rev-parse', 'HEAD')
        bare = self.root / 'bare'
        self.git('clone', '-q', '--bare', str(self.repo), str(bare))
        self.git('remote', 'add', 'origin', str(bare))
        self.git('checkout', '-qb', self.req['branch'])
        h.write_request(self.job, self.req)

    def commit_push(self, path):
        target = self.repo / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text('change')
        self.git('add', '.')
        self.git('commit', '-qm', 'change')
        self.git('push', '-q', 'origin', 'HEAD')
        self.publish_result(dict(self.returned(), headSha=self.git('rev-parse', 'HEAD')))

    def test_verify_allowed_wrong_sha_disallowed_and_prefix_boundary(self):
        self.setup_git()
        self.commit_push('allowed/file')
        before = self.git('rev-parse', 'HEAD')
        self.assertEqual(h.verify(self.job, self.repo)['headSha'], before)
        self.assertEqual(self.git('rev-parse', 'HEAD'), before)
        self.publish_result(self.returned())
        with self.assertRaises(ValueError):
            h.verify(self.job, self.repo)
        self.commit_push('allowed-escape/file')
        with self.assertRaises(ValueError):
            h.verify(self.job, self.repo)

    def test_verify_wrong_base_and_reverted_disallowed_commit(self):
        self.setup_git()
        self.commit_push('outside')
        self.git('revert', '--no-edit', 'HEAD')
        self.git('push', '-q', 'origin', 'HEAD')
        self.publish_result(dict(self.returned(), headSha=self.git('rev-parse', 'HEAD')))
        with self.assertRaises(ValueError):
            h.verify(self.job, self.repo)
        # Valid SHA but wrong merge-base must still fail.
        expected = dict(self.req, baseSha=self.git('rev-parse', 'HEAD'))
        h.write_request(self.job, expected, new_round=True)
        self.publish_result(dict(self.returned(), headSha=self.git('rev-parse', 'HEAD')))
        with self.assertRaises(ValueError):
            h.verify(self.job, self.repo)


if __name__ == '__main__':
    unittest.main()
