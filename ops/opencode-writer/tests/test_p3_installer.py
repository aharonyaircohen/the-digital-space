#!/usr/bin/env python3
"""Installer APIs in private fixtures; no production entry or installed paths invoked."""
import datetime
import fcntl
import importlib.util
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('fixture_installer', SOURCE / 'p3/installer.py')
i = importlib.util.module_from_spec(spec)
spec.loader.exec_module(i)


def fixture_validate(path):
    if path.is_symlink() or path.exists() and not path.is_file():
        raise ValueError('unsafe fixture target')
    for parent in path.parents:
        if parent.is_symlink():
            raise ValueError('unsafe fixture parent')


def stat_metadata(st):
    """Meaningful stat fields; excludes atime, which reads bump on strictatime mounts."""
    return (st.st_mode, st.st_size, st.st_mtime_ns, st.st_ino, st.st_uid, st.st_gid)


def sentinel_snapshot(path):
    """File content plus atime-independent metadata for tamper comparisons."""
    path = Path(path)
    return (path.read_bytes(),) + stat_metadata(path.stat())


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(tempfile.mkdtemp(prefix='kod-p3-install-'))

    def transaction(self):
        return i.Transaction(self.base / 'backup', validate=fixture_validate, publish=i.publish_bytes)

    def test_backup_manifest_hash_mode_owner_and_new_absent(self):
        target = self.base / 'target'
        target.write_bytes(b'old')
        target.chmod(0o640)
        tx = self.transaction()
        entry = tx.save(target)
        new = tx.save(self.base / 'new')
        tx.replace(entry, b'new')
        tx.replace(new, b'created', mode=0o644, uid=os.getuid(), gid=os.getgid())
        self.assertEqual(target.stat().st_mode & 0o777, 0o640)
        manifest = json.loads((tx.backup / 'manifest.json').read_text())
        self.assertEqual(manifest[0]['sha256'], i.digest(b'old'))
        self.assertEqual(manifest[0]['uid'], os.getuid())
        self.assertTrue(manifest[1]['absent'])
        self.assertEqual((tx.backup / entry['backup']).read_bytes(), b'old')

    def test_backup_failure_prevents_replacement_and_partial_manifest_retained(self):
        target = self.base / 'target'
        target.write_bytes(b'old')
        tx = self.transaction()
        entry = tx.save(target)
        with patch.object(i.os, 'replace', side_effect=OSError('injected rename failure')):
            with self.assertRaises(OSError):
                tx.replace(entry, b'new')
        self.assertEqual(target.read_bytes(), b'old')
        self.assertTrue((tx.backup / 'manifest.json').is_file())
        self.assertTrue(list(self.base.glob('.installer-stage-*/payload')))

    def test_publish_fsync_before_replace_and_mode(self):
        events = []
        real_fsync, real_replace = os.fsync, os.replace
        def sync(fd):
            events.append('sync')
            return real_fsync(fd)
        def replace(a, b, **kwargs):
            events.append('replace')
            return real_replace(a, b, **kwargs)
        with patch.object(i.os, 'fsync', side_effect=sync), patch.object(i.os, 'replace', side_effect=replace):
            i.publish_bytes(self.base / 'new', b'bytes', 0o644, os.getuid(), os.getgid())
        self.assertEqual(events, ['sync', 'replace', 'sync'])
        self.assertEqual((self.base / 'new').stat().st_mode & 0o777, 0o644)

    def test_symlink_and_unsafe_ancestor_rejected(self):
        sentinel = self.base / 'sentinel'
        sentinel.write_bytes(b'unchanged')
        link = self.base / 'link'
        link.symlink_to(sentinel)
        with self.assertRaises(ValueError):
            self.transaction().save(link)
        with self.assertRaises(ValueError):
            i.safe_path(link)
        self.assertEqual(sentinel.read_bytes(), b'unchanged')
        # Explicit writable fixture ancestor: production-root validation must
        # refuse it even when TMPDIR itself is a private root-controlled job
        # path (no implicit assumption about /tmp being world-writable).
        writable = self.base / 'writable-ancestor'
        writable.mkdir()
        os.chmod(writable, 0o777)
        candidate = writable / 'new'
        with self.assertRaises(ValueError):
            i.atomic(candidate, b'bad', 0o644, os.getuid(), os.getgid())
        self.assertFalse(candidate.exists())

    def test_runner_swap_during_staging_never_writes_or_chowns_sentinel(self):
        runner = self.base / 'bin'
        runner.mkdir(mode=0o750)
        target = runner / 'runner'
        target.write_bytes(b'old')
        target.chmod(0o751)
        sentinel = self.base / 'outside'
        sentinel.mkdir()
        outside = sentinel / 'runner'
        outside.write_bytes(b'sentinel')
        before = sentinel_snapshot(outside)
        tx = self.transaction()
        entry = tx.save(target)
        moved = self.base / 'original-bin'
        account = SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())
        real_mkdir, real_chown = os.mkdir, os.fchown
        chowned = []
        def swap(path, *args, **kwargs):
            result = real_mkdir(path, *args, **kwargs)
            if str(path).startswith('.installer-stage-'):
                runner.rename(moved)
                runner.symlink_to(sentinel, target_is_directory=True)
            return result
        def chown(fd, uid, gid):
            chowned.append(Path(os.readlink(f'/proc/self/fd/{fd}')))
            return real_chown(fd, uid, gid)
        with i.pinned_runner_directory(runner, account, i.validate_runner_directory) as fd:
            tx.publish = lambda p, data, mode, uid, gid: i.publish_bytes(
                p, data, mode, uid, gid, parent_fd=fd)
            with patch.object(i.os, 'mkdir', side_effect=swap), patch.object(i.os, 'fchown', side_effect=chown):
                with self.assertRaises((ValueError, OSError)):
                    tx.replace(entry, b'new')
        self.assertTrue(chowned)
        self.assertTrue(all(p.is_relative_to(moved) for p in chowned))
        self.assertEqual(outside.read_bytes(), b'sentinel')
        self.assertEqual(sentinel_snapshot(outside), before)
        self.assertEqual((moved / 'runner').read_bytes(), b'old')
        self.assertEqual((tx.backup / entry['backup']).read_bytes(), b'old')

    def test_runner_swap_at_final_rename_uses_only_original_directory_fd(self):
        runner = self.base / 'bin'
        runner.mkdir(mode=0o750)
        target = runner / 'runner'
        target.write_bytes(b'old')
        target.chmod(0o751)
        original_metadata = target.stat()
        sentinel = self.base / 'outside'
        sentinel.mkdir()
        outside = sentinel / 'runner'
        outside.write_bytes(b'sentinel')
        before = sentinel_snapshot(outside)
        tx = self.transaction()
        entry = tx.save(target)
        moved = self.base / 'pinned-bin'
        account = SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())
        real_replace = os.replace
        def swap(*args, **kwargs):
            runner.rename(moved)
            runner.symlink_to(sentinel, target_is_directory=True)
            return real_replace(*args, **kwargs)
        with i.pinned_runner_directory(runner, account, i.validate_runner_directory) as fd:
            tx.publish = lambda p, data, mode, uid, gid: i.publish_bytes(
                p, data, mode, uid, gid, parent_fd=fd)
            with patch.object(i.os, 'replace', side_effect=swap):
                with self.assertRaises((ValueError, OSError)):
                    tx.replace(entry, b'new')
        self.assertEqual(outside.read_bytes(), b'sentinel')
        self.assertEqual(sentinel_snapshot(outside), before)
        self.assertEqual((moved / 'runner').read_bytes(), b'new')
        st = (moved / 'runner').stat()
        self.assertEqual((st.st_uid, st.st_gid, st.st_mode),
                         (original_metadata.st_uid, original_metadata.st_gid, original_metadata.st_mode))
        self.assertEqual((tx.backup / entry['backup']).read_bytes(), b'old')

    def test_staged_file_mutation_and_link_substitution_fail_with_backup(self):
        for attack in ('bytes', 'mode', 'symlink', 'stage-directory'):
            with self.subTest(attack=attack):
                case = self.base / attack
                case.mkdir()
                target = case / 'runner'
                target.write_bytes(b'old')
                sentinel = case / 'sentinel'
                sentinel.write_bytes(b'untouched')
                before = sentinel_snapshot(sentinel)
                tx = i.Transaction(case / 'backup', validate=fixture_validate, publish=i.publish_bytes)
                entry = tx.save(target)
                real_sync, real_mkdir = os.fsync, os.mkdir
                attacked = []
                def sync(fd):
                    result = real_sync(fd)
                    payload = Path(os.readlink(f'/proc/self/fd/{fd}'))
                    if payload.name == 'payload' and not attacked:
                        # Root fixture simulates tamper; production account cannot enter 0700 staging.
                        self.assertEqual(payload.parent.stat().st_mode & 0o777, 0o700)
                        self.assertEqual(payload.parent.stat().st_uid, os.geteuid())
                        if attack == 'bytes':
                            payload.write_bytes(b'bad')
                        elif attack == 'mode':
                            payload.chmod(0o666)
                        elif attack == 'symlink':
                            payload.rename(payload.with_name('retained'))
                            payload.symlink_to(sentinel)
                        attacked.append(True)
                    return result
                def mkdir(path, *args, **kwargs):
                    result = real_mkdir(path, *args, **kwargs)
                    if attack == 'stage-directory':
                        stage = case / path
                        stage.rename(case / 'retained-stage')
                        stage.symlink_to(case, target_is_directory=True)
                    return result
                with patch.object(i.os, 'fsync', side_effect=sync), patch.object(i.os, 'mkdir', side_effect=mkdir):
                    with self.assertRaises((ValueError, OSError)):
                        tx.replace(entry, b'new')
                self.assertEqual(target.read_bytes(), b'old')
                self.assertEqual(sentinel.read_bytes(), b'untouched')
                self.assertEqual(sentinel_snapshot(sentinel), before)
                self.assertEqual((tx.backup / entry['backup']).read_bytes(), b'old')
                self.assertTrue((tx.backup / 'manifest.json').is_file())

    def test_sentinel_metadata_ignores_atime_but_detects_real_tampering(self):
        sentinel = self.base / 'sentinel'

        def baseline():
            sentinel.write_bytes(b'original')
            sentinel.chmod(0o640)
            return sentinel_snapshot(sentinel)

        before = baseline()
        st = sentinel.stat()
        os.utime(sentinel, ns=(st.st_atime_ns + 10 ** 9, st.st_mtime_ns))
        self.assertEqual(sentinel_snapshot(sentinel), before, 'atime-only change must pass')

        for label, mutate in (
            ('content', lambda: sentinel.write_bytes(b'changed!')),  # equal size
            ('mode', lambda: sentinel.chmod(0o600)),
            ('size', lambda: sentinel.write_bytes(b'original extended')),
            ('mtime', lambda: os.utime(sentinel, ns=(sentinel.stat().st_atime_ns,
                                                     sentinel.stat().st_mtime_ns + 10 ** 9))),
        ):
            with self.subTest(change=label):
                before = baseline()
                mutate()
                self.assertNotEqual(sentinel_snapshot(sentinel), before,
                                    f'{label} change must fail')

        # Inode alone: a byte-, mode- and mtime-identical replacement must still fail.
        before = baseline()
        st = sentinel.stat()
        sentinel.rename(self.base / 'moved-sentinel')
        sentinel.write_bytes(b'original')
        sentinel.chmod(st.st_mode & 0o777)
        os.utime(sentinel, ns=(st.st_atime_ns, st.st_mtime_ns))
        self.assertNotEqual(sentinel_snapshot(sentinel), before, 'inode change must fail')

    def test_window_boundaries_and_idle(self):
        for hour, minute, blocked in ((3, 44, False), (3, 45, True), (4, 0, True),
                                      (4, 8, True), (4, 9, True), (4, 30, True), (4, 31, False)):
            now = datetime.datetime(2026, 12, 10, hour, minute)
            self.assertEqual(i.in_window(now), blocked)
        now = datetime.datetime(2026, 12, 10, 12)
        i.guard(now, '')
        i.guard(now, 'ocdev-job-x.service loaded inactive dead')
        for units in ('ocdev-job-x.service loaded active running',
                      'ocdev-job-x.service loaded activating start', 'unparseable'):
            with self.assertRaises(ValueError):
                i.guard(now, units)

    def test_verified_merge_source_tracked_only_and_dirty_rejection(self):
        repo = self.base / 'repo'
        repo.mkdir()
        def git(*args):
            return subprocess.check_output(['git', '-C', str(repo), *args], stderr=subprocess.STDOUT)
        git('init', '-q', '-b', 'develop')
        git('config', 'user.email', 'fixture@example.invalid')
        git('config', 'user.name', 'Fixture')
        source = repo / 'ops/opencode-writer'
        source.mkdir(parents=True)
        (source / 'file').write_bytes(b'tracked')
        (repo / '.gitignore').write_text('ignored\n')
        git('add', '.')
        git('commit', '-qm', 'base')
        git('checkout', '-qb', 'feature')
        (source / 'feature').write_bytes(b'feature')
        git('add', '.')
        git('commit', '-qm', 'feature')
        git('checkout', '-q', 'develop')
        git('merge', '--no-ff', '-qm', 'merge', 'feature')
        sha = git('rev-parse', 'HEAD').decode().strip()
        git('update-ref', 'refs/remotes/origin/develop', sha)
        (source / 'ignored').write_bytes(b'contamination')
        self.assertEqual(set(i.verify_source(source, sha)), {'file', 'feature'})
        (source / 'unknown').write_bytes(b'untracked')
        with self.assertRaises(ValueError):
            i.verify_source(source, sha)
        with self.assertRaises(ValueError):
            i.verify_source(source, '0' * 40)

    def test_one_parent_squash_requires_pinned_refs_clean_tree_and_blob_bytes(self):
        repo = self.base / 'squash'
        source = repo / 'ops/opencode-writer'
        source.mkdir(parents=True)
        def git(*args):
            return subprocess.check_output(['git', '-C', str(repo), *args], stderr=subprocess.STDOUT)
        git('init', '-q', '-b', 'develop')
        git('config', 'user.email', 'fixture@example.invalid')
        git('config', 'user.name', 'Fixture')
        target = source / 'file'
        target.write_bytes(b'base')
        git('add', '.')
        git('commit', '-qm', 'base')
        target.write_bytes(b'squashed feature')
        git('add', '.')
        git('commit', '-qm', 'squash')
        sha = git('rev-parse', 'HEAD').decode().strip()
        parent = git('rev-parse', 'HEAD^').decode().strip()
        self.assertEqual(len(git('rev-list', '--parents', '-n', '1', sha).split()), 2)
        git('update-ref', 'refs/remotes/origin/develop', sha)
        self.assertEqual(i.verify_source(source, sha), {'file': b'squashed feature'})
        for ref in ('refs/heads/develop', 'refs/remotes/origin/develop'):
            git('update-ref', ref, parent)
            with self.assertRaises(ValueError):
                i.verify_source(source, sha)
            git('update-ref', ref, sha)
        git('checkout', '-q', '--detach', parent)
        with self.assertRaises(ValueError):
            i.verify_source(source, sha)
        git('checkout', '-q', 'develop')
        for expected in (parent, sha[:12], 'g' * 40):
            with self.assertRaises(ValueError):
                i.verify_source(source, expected)
        target.write_bytes(b'dirty')
        with self.assertRaises(ValueError):
            i.verify_source(source, sha)
        git('update-index', '--assume-unchanged', str(target.relative_to(repo)))
        with self.assertRaisesRegex(ValueError, 'source bytes mismatch'):
            i.verify_source(source, sha)
        target.write_bytes(b'squashed feature')
        (source / 'untracked').write_bytes(b'dirty')
        with self.assertRaises(ValueError):
            i.verify_source(source, sha)

    def test_existing_runner_directory_expected_owner_mode_and_no_symlink(self):
        runner = self.base / 'bin'
        runner.mkdir(mode=0o750)
        before = stat_metadata(runner.stat())
        i.validate_runner_directory(runner, os.getuid(), os.getgid())
        self.assertEqual(stat_metadata(runner.stat()), before)
        for mode in (0o770, 0o757, 0o600):
            runner.chmod(mode)
            with self.assertRaises(ValueError):
                i.validate_runner_directory(runner, os.getuid(), os.getgid())
        runner.chmod(0o750)
        link = self.base / 'link'
        link.symlink_to(runner, target_is_directory=True)
        with self.assertRaises((ValueError, OSError)):
            i.validate_runner_directory(link, os.getuid(), os.getgid())
        with self.assertRaises((ValueError, OSError)):
            i.validate_runner_directory(link / 'missing', os.getuid(), os.getgid())
        if os.getuid() != 0:
            with self.assertRaises(ValueError):
                i.validate_runner_directory(runner, os.getuid() + 1, os.getgid())

    def test_layout_exact_paths_and_package(self):
        names = ['ocdev-writer', 'provision-ripgrep.py', 'sandbox/run-job.sh',
                 'sandbox/writer-supervisor.py', 'sandbox/ocdev-run-job',
                 'sandbox/ocdev-pull-patch', 'sandbox/ocdev-sandbox.sh']
        files = {name: b'' for name in names}
        files.update({str(p.relative_to(SOURCE)): p.read_bytes() for p in (SOURCE / 'p3').glob('*') if p.is_file()})
        layout = i.layout(files)
        self.assertEqual(str(layout['sandbox/ocdev-run-job']), '/usr/local/bin/ocdev-run-job')
        self.assertEqual(str(layout['sandbox/ocdev-sandbox.sh']), '/usr/local/lib/ocdev-sandbox.sh')
        self.assertEqual(str(layout['sandbox/run-job.sh']), '/home/ocdev/bin/run-job.sh')
        self.assertEqual(str(layout['p3/write_policy.py']), '/srv/ops/bin/opencode-writer/p3/write_policy.py')
        siblings = i.sibling_layout(files)
        self.assertEqual([(src, str(dst)) for src, dst in siblings],
                         [('p3/write_policy.py', '/home/ocdev/bin/write_policy.py'),
                          ('p3/job-tmp.sh', '/home/ocdev/bin/job-tmp.sh')])
        with self.assertRaises(ValueError):
            i.layout({})

    def test_unknown_dirty_clone_full_archive_and_atomic_owned_recovery_state(self):
        home = self.base / 'home'
        clone = home / 'work/clone'
        clone.mkdir(parents=True)
        (home / 'out').mkdir()
        subprocess.check_call(['git', '-C', str(clone), 'init', '-q'])
        (clone / 'precious').write_bytes(b'unknown edits')
        tx = self.transaction()
        account = SimpleNamespace(pw_uid=65534 if os.geteuid() == 0 else os.getuid(),
                                  pw_gid=65534 if os.geteuid() == 0 else os.getgid())
        with patch.object(tx, 'validate', fixture_validate):
            i.recovery(home, clone, tx.backup, tx, account)
        state = home / '.job-state'
        self.assertTrue(state.read_text().startswith('recovery-'))
        self.assertEqual(state.stat().st_mode & 0o777, 0o600)
        self.assertEqual(state.stat().st_uid, account.pw_uid)
        self.assertEqual((clone / 'precious').read_bytes(), b'unknown edits')
        self.assertIn('clone/.git/', (tx.backup / 'clone.tar.list').read_text())
        self.assertEqual(i.digest((tx.backup / 'clone.tar').read_bytes()),
                         (tx.backup / 'clone.tar.sha256').read_text().strip())

    def test_recovery_handoff_preserves_old_patch_and_refuses_unsafe_state(self):
        home = self.base / 'home'
        clone = home / 'work/clone'
        clone.mkdir(parents=True)
        subprocess.check_call(['git', '-C', str(clone), 'init', '-q'])
        (clone / 'precious').write_bytes(b'remainder')
        old = home / 'out/old'
        old.mkdir(parents=True)
        (old / 'latest.patch').write_bytes(b'authoritative old patch')
        state = home / '.job-state'
        state.write_text('handoff:old\n')
        state.chmod(0o644)
        tx = self.transaction()
        account = SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())
        with self.assertRaises(ValueError):
            i.recovery(home, clone, tx.backup, tx, account)
        self.assertFalse((tx.backup / 'clone.tar').exists())
        state.chmod(0o600)
        i.recovery(home, clone, tx.backup, tx, account)
        self.assertEqual((old / 'latest.patch').read_bytes(), b'authoritative old patch')
        manifest = json.loads((tx.backup / 'manifest.json').read_text())
        self.assertTrue(any(e['path'] == str(old / 'latest.patch') for e in manifest))
        self.assertTrue(state.read_text().startswith('recovery-'))

    def test_full_install_fixture_backups_before_changes_and_partial_failure(self):
        repo = self.base / 'source'
        source = repo / 'ops/opencode-writer'
        source.mkdir(parents=True)
        names = ['ocdev-writer', 'provision-ripgrep.py', 'sandbox/run-job.sh',
                 'sandbox/writer-supervisor.py', 'sandbox/ocdev-run-job',
                 'sandbox/ocdev-pull-patch', 'sandbox/ocdev-sandbox.sh']
        names += [str(p.relative_to(SOURCE)) for p in (SOURCE / 'p3').glob('*')
                  if p.suffix in ('.py', '.sh')]
        for name in names:
            path = source / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes((SOURCE / name).read_bytes())
        def git(*args):
            return subprocess.check_output(['git', '-C', str(repo), *args], stderr=subprocess.STDOUT)
        git('init', '-q', '-b', 'develop')
        git('config', 'user.email', 'fixture@example.invalid')
        git('config', 'user.name', 'Fixture')
        git('add', '.')
        git('commit', '-qm', 'base')
        git('checkout', '-qb', 'feature')
        (repo / 'feature').write_text('fixture')
        git('add', '.')
        git('commit', '-qm', 'feature')
        git('checkout', '-q', 'develop')
        git('merge', '--squash', 'feature')
        git('commit', '-qm', 'squash feature')
        sha = git('rev-parse', 'HEAD').decode().strip()
        git('update-ref', 'refs/remotes/origin/develop', sha)
        files = i.verify_source(source, sha)
        root = self.base / 'root'
        mapping = i.layout(files, root)
        siblings = i.sibling_layout(files, root)
        changelog = root / 'srv/ops/CHANGELOG.md'
        rg = root / 'home/ocdev/.cache/opencode/bin/rg'
        state = root / 'home/ocdev/.job-state'
        home_bin = root / 'home/ocdev/bin'
        home_bin.mkdir(parents=True, exist_ok=True)
        home_bin.chmod(0o750)
        for target in list(mapping.values()) + [t for _, t in siblings] + [changelog, rg, state]:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(b'old')
            target.chmod(0o644)
        rg.chmod(0o755)
        state.write_bytes(b'')
        state.chmod(0o600)
        clone = root / 'home/ocdev/work/the-digital-space'
        clone.mkdir(parents=True)
        subprocess.check_call(['git', '-C', str(clone), 'init', '-q'])
        def ensure(path):
            path.mkdir(parents=True, exist_ok=True)
        checks = []
        def provision(**kw):
            # This callback replaces P2 only inside the fixture. The real worker calls P2.
            backup = kw['backup_dir']
            manifest = json.loads((backup / 'manifest.json').read_text())
            self.assertTrue(any(e['path'] == str(changelog) for e in manifest))
            self.assertTrue(all((backup / e['backup']).read_bytes() ==
                                Path(e['path']).read_bytes() for e in manifest if not e['absent']))
            checks.append('all backups precede provision')
            rg.write_bytes(b'fixture rg')
        account = SimpleNamespace(pw_uid=os.getuid(), pw_gid=os.getgid())
        def publish(path, data, mode, uid, gid):
            fixture_validate(path)
            i.publish_bytes(path, data, mode, uid, gid)
        i.install(sha, source=source, root=root, guard_fn=lambda: checks.append('guard'),
                  ensure_dir=ensure, validate=fixture_validate, publish=publish,
                  provision_fn=provision, account=account)
        self.assertEqual(checks, ['guard', 'all backups precede provision', 'guard'])
        for name, target in list(mapping.items()) + siblings:
            self.assertEqual(target.read_bytes(), files[name])
            self.assertEqual(target.stat().st_mode & 0o777, 0o644)
        # Shared policy module is installed beside supervisor for standalone import.
        self.assertEqual((root / 'home/ocdev/bin/write_policy.py').read_bytes(), files['p3/write_policy.py'])
        self.assertTrue(changelog.read_text().startswith('## '))
        self.assertIn(sha, changelog.read_text())
        self.assertTrue(changelog.read_text().endswith('old'))
        backups = list((root / 'srv/ops/backups/opencode-writer').iterdir())
        manifest = json.loads((backups[0] / 'manifest.json').read_text())
        self.assertTrue(any(e['path'].endswith('/home/ocdev/bin/write_policy.py') for e in manifest))
        # A second transaction fails mid-publish; backups and exact partial state remain.
        changed = []
        def failing_publish(path, data, mode, uid, gid):
            if path in mapping.values():
                changed.append(path)
                if len(changed) == 2:
                    raise OSError('fixture partial install')
            publish(path, data, mode, uid, gid)
        with self.assertRaises(OSError):
            i.install(sha, source=source, root=root, guard_fn=lambda: None,
                      ensure_dir=ensure, validate=fixture_validate, publish=failing_publish,
                      provision_fn=lambda **kw: None, account=account)
        backups = list((root / 'srv/ops/backups/opencode-writer').iterdir())
        self.assertEqual(len(backups), 2)
        self.assertTrue(all((b / 'manifest.json').is_file() for b in backups))

    def test_actual_exclusive_upgrade_and_clone_contention_fail_closed(self):
        output = self.base / 'calls'
        lock = self.base / 'packaging'
        clone = self.base / 'clone'
        lock.touch()
        clone.touch()
        launcher = self.base / 'launcher'
        launcher.write_text('acquire_packaging_lock() { exec {packaging_lock_fd}<>"' + str(lock) +
                            '"; flock -sn "$packaging_lock_fd"; }\n')
        shell = (SOURCE / 'install.sh').read_text()
        shell = shell.replace('source /usr/local/bin/ocdev-run-job', 'source ' + str(launcher))
        shell = shell.replace('/home/ocdev/.job.lock', str(clone)).replace('$EUID == 0', '1 == 1')
        shell = shell.replace('python3 "$base/p3/installer.py"', 'fake_worker')
        shell = shell.replace('set -euo pipefail', 'set -euo pipefail\n' +
                             'fake_worker() { printf "%s\\n" "$*" >> "' + str(output) + '"; }')
        fixture = self.base / 'install.sh'
        fixture.write_text(shell)
        for path, kind in ((lock, fcntl.LOCK_SH), (clone, fcntl.LOCK_EX)):
            with path.open('r+') as holder:
                fcntl.flock(holder, kind | fcntl.LOCK_NB)
                r = subprocess.run(['bash', str(fixture), 'a' * 40], capture_output=True, timeout=4)
                self.assertEqual(r.returncode, 3, r.stderr)
                self.assertNotIn('install ', output.read_text())

    def test_install_shell_reuses_lock_upgrade_and_parent_ownership(self):
        # Execute a relocated fixture copy with definitions-only shell dependencies.
        output = self.base / 'commands'
        launcher = self.base / 'launcher'
        launcher.write_text('acquire_packaging_lock() { exec {packaging_lock_fd}<>"' + str(self.base / 'lock') + '"; }\n')
        clone_lock = self.base / 'clone-lock'
        clone_lock.touch()
        shell = (SOURCE / 'install.sh').read_text().replace('source /usr/local/bin/ocdev-run-job', 'source ' + str(launcher))
        shell = shell.replace('/home/ocdev/.job.lock', str(clone_lock)).replace('$EUID == 0', '1 == 1')
        shell = shell.replace('python3 "$base/p3/installer.py"', 'fake_worker')
        definitions = '''fake_worker() { printf '%s\\n' "$*" >> "''' + str(output) + '''"; }
flock() { printf '%s\\n' "flock $*" >> "''' + str(output) + '''"; }
'''
        fixture = self.base / 'install.sh'
        fixture.write_text(shell.replace('set -euo pipefail', 'set -euo pipefail\n' + definitions))
        r = subprocess.run(['bash', str(fixture), 'a' * 40], capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        commands = output.read_text()
        self.assertIn('flock -xn', commands)
        self.assertIn('install ' + 'a' * 40, commands)
        self.assertIn('verify ' + 'a' * 40, commands)


if __name__ == '__main__':
    unittest.main()
