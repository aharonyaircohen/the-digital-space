#!/usr/bin/env python3
"""Offline, deterministic tests for the pinned rg provisioner.

By default a tiny deterministic tar.gz and an executable stub ``rg`` are
generated at startup, and a TEST COPY of the provisioner carries the generated
fixture pins; the in-process module and CLI subprocesses share that boundary.
Fixtures live in retained TMPDIR scratch directories for evidence. Set
``KOD_TEST_REAL_ARCHIVE=1`` to exercise the real VPS archive with the original
production module and its known production pins. No network, model, systemd
unit, installed file, setting or production file is touched; nothing is deleted.
"""
from __future__ import annotations

import importlib.util
import io
import json
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
from unittest import mock

from ripgrep_fixture import (
    PRODUCTION_ARCHIVE_SHA,
    PRODUCTION_BINARY_SHA,
    PRODUCTION_MEMBER,
    build_fixture,
    sha256,
)

TESTS_DIR = Path(__file__).resolve().parent
PRODUCTION_MODULE_PATH = TESTS_DIR.parent / 'provision-ripgrep.py'
REAL_ARCHIVE = Path('/home/ocdev/.cache/opencode/bin/ripgrep-15.1.0-x86_64-unknown-linux-musl.tar.gz')
TMPDIR = os.environ.get('TMPDIR') or tempfile.gettempdir()

# Immutable known production pins, kept separate from generated fixture pins.
# No test compares a fixture digest against these production values.
PINNED_ARCHIVE_SHA = PRODUCTION_ARCHIVE_SHA
PINNED_BINARY_SHA = PRODUCTION_BINARY_SHA

FIXTURE_ROOT = Path(tempfile.mkdtemp(prefix='kod113-ripgrep-fixture-', dir=TMPDIR))
(FIXTURE_ARCHIVE, TEST_PROVISIONER, FIXTURE_ARCHIVE_SHA,
 FIXTURE_BINARY_SHA, MEMBER) = build_fixture(PRODUCTION_MODULE_PATH, FIXTURE_ROOT)

KOD_REAL = os.environ.get('KOD_TEST_REAL_ARCHIVE') == '1'
if KOD_REAL:
    MODULE_PATH = PRODUCTION_MODULE_PATH
    ACTIVE_ARCHIVE = REAL_ARCHIVE
else:
    MODULE_PATH = TEST_PROVISIONER
    ACTIVE_ARCHIVE = FIXTURE_ARCHIVE
    PINNED_ARCHIVE_SHA = FIXTURE_ARCHIVE_SHA
    PINNED_BINARY_SHA = FIXTURE_BINARY_SHA


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses needs the module registered
    spec.loader.exec_module(module)
    return module


mod = _load_module('provision_ripgrep_active', MODULE_PATH)
prod_mod = mod if KOD_REAL else _load_module(
    'provision_ripgrep_production', PRODUCTION_MODULE_PATH)


def unprivileged_identity():
    """An identity that is never root: nobody when root, else the runner.

    CI may have no ocdev account; a non-root runner is already unprivileged and
    cannot setuid, so its own uid/gid are used without demotion.
    """
    import pwd
    if os.geteuid() == 0:
        try:
            account = pwd.getpwnam('nobody')
            return account.pw_uid, account.pw_gid
        except KeyError:
            return 65534, 65534
    return os.geteuid(), os.getegid()


def pinned_binary() -> bytes:
    with tarfile.open(ACTIVE_ARCHIVE, 'r:gz') as tar:
        return tar.extractfile(MEMBER).read()


def make_archive(path: Path, entries) -> Path:
    """entries: iterable of (name, data|None, tarinfo_type, linkname)."""
    with tarfile.open(path, 'w:gz') as tar:
        for name, data, kind, linkname in entries:
            info = tarfile.TarInfo(name)
            info.type = kind
            info.mode = 0o755 if kind == tarfile.REGTYPE else 0o777
            info.linkname = linkname
            if kind == tarfile.REGTYPE:
                payload = data if data is not None else b''
                info.size = len(payload)
                tar.addfile(info, io.BytesIO(payload))
            else:
                info.size = 0
                tar.addfile(info)
    return path


class Fixture(unittest.TestCase):
    """Shared scratch setup; fixtures are deliberately retained."""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix='kod113-ripgrep-', dir=TMPDIR))
        self.archive = self.root / 'ripgrep.tar.gz'
        shutil.copyfile(ACTIVE_ARCHIVE, self.archive)
        self.cache = self.root / 'cache-bin'
        self.cache.mkdir(mode=0o755)
        self.target = self.cache / 'rg'
        self.backups = self.root / 'backups'
        self.backups.mkdir(mode=0o700)
        self.print_fixture = True

    def tearDown(self):
        if getattr(self, 'print_fixture', False):
            print(f'fixture={self.root}', flush=True)

    def base_kwargs(self):
        return dict(archive=self.archive, target=self.target,
                    backup_dir=self.backups, do_chown=False)

    def custom_kwargs(self, archive: Path):
        # Pinned archive SHA is relaxed only for these hand-built fixtures;
        # member validation is still exercised against the pinned binary SHA.
        patch = mock.patch.object(mod, 'ARCHIVE_SHA256', sha256(archive.read_bytes()))
        patch.start()
        self.addCleanup(patch.stop)
        return dict(archive=archive, target=self.target, backup_dir=self.backups,
                    do_chown=False)

    def assert_stage_clean(self, directory: Path):
        leftovers = [p.name for p in directory.iterdir()
                     if '.stage-' in p.name or '.backup-' in p.name]
        self.assertEqual(leftovers, [], f'staging leftovers: {leftovers}')


class PinnedDefaults(Fixture):
    def test_pinned_hash_defaults_stay_pinned(self):
        self.assertEqual(prod_mod.ARCHIVE_SHA256, PRODUCTION_ARCHIVE_SHA)
        self.assertEqual(prod_mod.BINARY_SHA256, PRODUCTION_BINARY_SHA)
        self.assertEqual(prod_mod.MEMBER_NAME, PRODUCTION_MEMBER)
        self.assertEqual(sha256(ACTIVE_ARCHIVE.read_bytes()), PINNED_ARCHIVE_SHA)
        self.assertEqual(sha256(pinned_binary()), PINNED_BINARY_SHA)
        self.assertEqual(mod.ARCHIVE_SHA256, PINNED_ARCHIVE_SHA)
        self.assertEqual(mod.BINARY_SHA256, PINNED_BINARY_SHA)
        self.assertEqual(mod.MEMBER_NAME, MEMBER)
        # A patch of a test copy must not leak into the production constants.
        with mock.patch.object(prod_mod, 'BINARY_SHA256', '0' * 64):
            self.assertEqual(
                PRODUCTION_MODULE_PATH.read_text().count(PRODUCTION_BINARY_SHA), 1)


class HashValidation(Fixture):
    def test_bad_archive_hash_rejected_before_any_write(self):
        data = bytearray(self.archive.read_bytes())
        data[len(data) // 2] ^= 0xFF
        self.archive.write_bytes(bytes(data))
        with self.assertRaisesRegex(mod.ProvisionError, 'archive SHA256 mismatch'):
            mod.provision(**self.base_kwargs())
        self.assertFalse(self.target.exists())
        self.assert_stage_clean(self.cache)

    def test_bad_member_hash_rejected_before_any_write(self):
        # Patch only the imported module's pinned member digest for this case.
        with mock.patch.object(mod, 'BINARY_SHA256', '0' * 64):
            with self.assertRaisesRegex(mod.ProvisionError, 'member SHA256 mismatch'):
                mod.provision(**self.base_kwargs())
        self.assertFalse(self.target.exists())
        self.assert_stage_clean(self.cache)


class MemberSafety(Fixture):
    def test_missing_member_rejected(self):
        archive = make_archive(self.root / 'missing.tar.gz', [
            (MEMBER.rsplit('/', 1)[0], None, tarfile.DIRTYPE, ''),
        ])
        with self.assertRaisesRegex(mod.ProvisionError, 'member missing'):
            mod.provision(**self.custom_kwargs(archive))
        self.assertFalse(self.target.exists())

    def test_duplicate_member_rejected(self):
        archive = make_archive(self.root / 'duplicate.tar.gz', [
            (MEMBER, pinned_binary(), tarfile.REGTYPE, ''),
            (MEMBER, pinned_binary(), tarfile.REGTYPE, ''),
        ])
        with self.assertRaisesRegex(mod.ProvisionError, 'duplicate archive member'):
            mod.provision(**self.custom_kwargs(archive))
        self.assertFalse(self.target.exists())

    def test_nonregular_member_rejected(self):
        archive = make_archive(self.root / 'symlink.tar.gz', [
            (MEMBER, None, tarfile.SYMTYPE, 'elsewhere/rg'),
        ])
        with self.assertRaisesRegex(mod.ProvisionError, 'not a regular file'):
            mod.provision(**self.custom_kwargs(archive))
        self.assertFalse(self.target.exists())

    def test_path_traversal_member_rejected(self):
        for unsafe in ('../escape/rg', MEMBER.replace(MEMBER.split('/')[0], '/tmp/evil')):
            with self.subTest(name=unsafe):
                archive = make_archive(self.root / 'traversal.tar.gz', [
                    (unsafe, pinned_binary(), tarfile.REGTYPE, ''),
                ])
                kwargs = self.custom_kwargs(archive)
                patch = mock.patch.object(mod, 'MEMBER_NAME', unsafe)
                patch.start()
                self.addCleanup(patch.stop)
                with self.assertRaisesRegex(mod.ProvisionError,
                                            'unsafe member path traversal|member missing'):
                    mod.provision(**kwargs)
                self.assertFalse(self.target.exists())


class DestinationSafety(Fixture):
    def test_symlinked_target_directory_rejected(self):
        real = self.root / 'real-cache'
        real.mkdir(mode=0o700)
        link = self.root / 'linked-cache'
        link.symlink_to(real, target_is_directory=True)
        with self.assertRaisesRegex(mod.ProvisionError, 'follows a symlink'):
            mod.provision(archive=self.archive, target=link / 'rg',
                          backup_dir=self.backups, do_chown=False)

    def test_symlink_target_rejected(self):
        self.target.symlink_to(self.root / 'somewhere')
        with self.assertRaisesRegex(mod.ProvisionError, 'not a regular file'):
            mod.provision(**self.base_kwargs())

    def test_symlinked_backup_directory_rejected(self):
        self.target.write_bytes(b'old binary')
        real = self.root / 'real-backups'
        real.mkdir(mode=0o700)
        link = self.root / 'linked-backups'
        link.symlink_to(real, target_is_directory=True)
        with self.assertRaisesRegex(mod.ProvisionError, 'follows a symlink'):
            mod.provision(archive=self.archive, target=self.target,
                          backup_dir=link, do_chown=False)

    def test_world_writable_target_directory_rejected(self):
        os.chmod(self.cache, 0o777)
        with self.assertRaisesRegex(mod.ProvisionError, 'group/world writable'):
            mod.provision(**self.base_kwargs())


class Publication(Fixture):
    def test_normal_install_mode_and_content(self):
        result = mod.provision(**self.base_kwargs())
        self.assertEqual(result.action, 'installed')
        self.assertIsNone(result.backup)
        self.assertEqual(sha256(self.target.read_bytes()), PINNED_BINARY_SHA)
        self.assertEqual(os.stat(self.target).st_mode & 0o777, 0o755)
        self.assertEqual(result.target, self.target)
        self.assert_stage_clean(self.cache)
        self.assert_stage_clean(self.backups)

    def test_idempotent_second_run_does_not_replace(self):
        first = mod.provision(**self.base_kwargs())
        inode = os.stat(self.target).st_ino
        second = mod.provision(**self.base_kwargs())
        self.assertEqual(first.action, 'installed')
        self.assertEqual(second.action, 'unchanged')
        self.assertEqual(os.stat(self.target).st_ino, inode)
        self.assertEqual(list(self.backups.iterdir()), [])
        self.assert_stage_clean(self.cache)

    def test_backup_and_atomic_replacement(self):
        old = b'previous-installed-binary'
        self.target.write_bytes(old)
        old_sha = sha256(old)
        inode = os.stat(self.target).st_ino
        os.chmod(self.target, 0o755)
        result = mod.provision(**self.base_kwargs())
        self.assertEqual(result.action, 'replaced')
        self.assertIsNotNone(result.backup)
        self.assertIn(old_sha[:12], result.backup.name)
        self.assertEqual(sha256(result.backup.read_bytes()), old_sha)
        self.assertEqual(os.stat(result.backup).st_mode & 0o777, 0o600)
        self.assertEqual(sha256(self.target.read_bytes()), PINNED_BINARY_SHA)
        self.assertEqual(os.stat(self.target).st_mode & 0o777, 0o755)
        self.assertNotEqual(os.stat(self.target).st_ino, inode)
        self.assert_stage_clean(self.cache)
        self.assert_stage_clean(self.backups)

    def test_wrong_mode_existing_target_is_replaced(self):
        self.target.write_bytes(pinned_binary())
        os.chmod(self.target, 0o644)
        result = mod.provision(**self.base_kwargs())
        self.assertEqual(result.action, 'replaced')
        self.assertEqual(os.stat(self.target).st_mode & 0o777, 0o755)

class ResolverContract(Fixture):
    def test_actual_retained_resolver(self):
        proc = subprocess.run(['node', str(TESTS_DIR / 'ripgrep_resolver_contract.mjs'),
                               str(MODULE_PATH), str(self.archive), str(self.root),
                               PINNED_ARCHIVE_SHA, PINNED_BINARY_SHA],
                              capture_output=True, text=True, check=True)
        self.assertIn('PASS provisioned-cache-green-json', proc.stdout)
        self.assertIn('PASS missing-cache-red-enosys', proc.stdout)
        print(proc.stdout, end='')

    def test_cli_explicit_paths_without_root(self):
        proc = subprocess.run(
            ['python3', str(MODULE_PATH), '--archive', str(self.archive),
             '--target', str(self.target), '--backup-dir', str(self.backups),
             '--no-chown'],
            capture_output=True, text=True, check=True)
        self.assertIn('installed:', proc.stdout)
        self.assertIn(PINNED_BINARY_SHA, proc.stdout)
        self.assertEqual(sha256(self.target.read_bytes()), PINNED_BINARY_SHA)


class ExistingTargetBounds(Fixture):
    LIMIT = 8

    def setUp(self):
        super().setUp()
        # Tiny offline payloads keep all limit interleavings deterministic.
        for patch in (mock.patch.object(mod, 'MAX_TARGET_BYTES', self.LIMIT),
                      mock.patch.object(mod, '_CHUNK', 4),
                      mock.patch.object(mod, 'BINARY_SHA256', sha256(b'new')),
                      mock.patch.object(mod, '_read_validated_archive', return_value=b'new')):
            patch.start()
            self.addCleanup(patch.stop)
        self.target.write_bytes(b'old')
        self.original_inode = self.target.stat().st_ino
        self.saved_backup = self.backups / 'retained-backup'
        self.saved_backup.write_bytes(b'keep')

    def assert_preserved(self, expected_target, published_backup=False):
        self.assertEqual(self.target.stat().st_ino, self.original_inode)
        self.assertEqual(self.target.read_bytes(), expected_target)
        self.assertEqual(self.saved_backup.read_bytes(), b'keep')
        backups = [p.read_bytes() for p in self.backups.iterdir() if p != self.saved_backup]
        self.assertEqual(backups, [b'old'] if published_backup else [])
        for directory in (self.root, self.cache, self.backups):
            self.assert_stage_clean(directory)

    def test_oversized_target_rejected_before_read(self):
        self.target.write_bytes(b'x' * (self.LIMIT + 1))
        with mock.patch.object(mod.os, 'read', side_effect=AssertionError('oversized read')):
            with self.assertRaisesRegex(mod.ProvisionError, 'existing target size out of bounds'):
                mod.provision(**self.base_kwargs())
        self.assert_preserved(b'x' * (self.LIMIT + 1))

    def test_exact_limit_target_can_be_backed_up(self):
        self.target.write_bytes(b'x' * self.LIMIT)
        result = mod.provision(**self.base_kwargs())
        self.assertEqual(self.target.read_bytes(), b'new')
        self.assertEqual(result.backup.read_bytes(), b'x' * self.LIMIT)
        self.assertEqual(self.saved_backup.read_bytes(), b'keep')

    def assert_growth_bounded(self, phase):
        bounded_chunks = mod._bounded_chunks
        read = os.read
        consumed = 0
        injected = False
        writes = []
        write_all = mod._write_all

        def record_write(fd, data):
            writes.append(len(data))
            return write_all(fd, data)

        def grow_after_read(fd, size):
            nonlocal consumed, injected
            chunk = read(fd, size)
            consumed += len(chunk)
            if not injected:
                injected = True
                writer = os.open(f'/proc/self/fd/{fd}', os.O_WRONLY | os.O_APPEND)
                try:
                    os.write(writer, b'g' * self.LIMIT)
                finally:
                    os.close(writer)
            return chunk

        def interleave(fd, limit, label):
            if label == phase:
                with mock.patch.object(mod.os, 'read', grow_after_read):
                    yield from bounded_chunks(fd, limit, label)
            else:
                yield from bounded_chunks(fd, limit, label)

        with mock.patch.object(mod, '_bounded_chunks', interleave), \
                mock.patch.object(mod, '_write_all', record_write):
            with self.assertRaisesRegex(mod.ProvisionError, phase + ' size out of bounds while reading'):
                mod.provision(**self.base_kwargs())
        self.assertTrue(injected)
        self.assertEqual(consumed, self.LIMIT + 1)
        if phase == 'backup source':
            self.assertLessEqual(sum(writes), self.LIMIT)
        expected = b'old' if phase == 'backup copy' else b'old' + b'g' * self.LIMIT
        self.assert_preserved(expected, published_backup=phase == 'retired target')

    def test_growth_during_target_hash(self):
        self.assert_growth_bounded('existing target')

    def test_growth_during_backup_copy(self):
        self.assert_growth_bounded('backup source')

    def test_growth_during_backup_verification(self):
        self.assert_growth_bounded('backup copy')

    def test_growth_during_retired_verification_restores_target(self):
        self.assert_growth_bounded('retired target')


class Interleavings(Fixture):
    def test_directory_substitution_retains_old_and_backup(self):
        self.target.write_bytes(b'old')
        outside = self.root / 'outside'
        outside.mkdir()
        victim = outside / 'rg'
        victim.write_bytes(b'outside')
        victim.chmod(0o640)
        before = victim.stat()
        moved = self.root / 'moved-cache'
        stage = mod._stage_binary

        def substitute(*args):
            result = stage(*args)
            self.cache.rename(moved)
            self.cache.symlink_to(outside, target_is_directory=True)
            return result

        with mock.patch.object(mod, '_stage_binary', substitute):
            with self.assertRaisesRegex(mod.ProvisionError, 'no longer names pinned'):
                mod.provision(**self.base_kwargs())
        self.assertEqual((moved / 'rg').read_bytes(), b'old')
        self.assertEqual(victim.read_bytes(), b'outside')
        self.assertEqual((victim.stat().st_uid, victim.stat().st_mode),
                         (before.st_uid, before.st_mode))
        self.assertEqual([p.read_bytes() for p in self.backups.iterdir()], [b'old'])
        self.assert_stage_clean(moved)

    def test_ancestor_substitution_is_reported(self):
        stage = mod._stage_binary
        moved = self.root.with_name(self.root.name + '-moved')
        def substitute(*args):
            result = stage(*args)
            self.root.rename(moved)
            self.root.mkdir()
            return result
        with mock.patch.object(mod, '_stage_binary', substitute):
            with self.assertRaisesRegex(mod.ProvisionError, 'no longer names pinned'):
                mod.provision(**self.base_kwargs())
        self.assertFalse((moved / 'cache-bin/rg').exists())

    def test_substitution_at_atomic_exchange_restores_old(self):
        self.target.write_bytes(b'old')
        moved = self.root / 'moved'
        rename = mod._renameat2
        def substitute(srcfd, src, dstfd, dst, flags):
            if flags == mod._RENAME_EXCHANGE and not moved.exists():
                self.cache.rename(moved)
                self.cache.mkdir()
                (self.cache / 'rg').write_bytes(b'outside')
            return rename(srcfd, src, dstfd, dst, flags)
        with mock.patch.object(mod, '_renameat2', substitute):
            with self.assertRaisesRegex(mod.ProvisionError, 'no longer names pinned'):
                mod.provision(**self.base_kwargs())
        self.assertEqual((moved / 'rg').read_bytes(), b'old')
        self.assertEqual(self.target.read_bytes(), b'outside')
        self.assertEqual([p.read_bytes() for p in self.backups.iterdir()], [b'old'])

    def test_backup_failure_preserves_target(self):
        self.target.write_bytes(b'old')
        with mock.patch.object(mod, '_write_all', side_effect=OSError('backup write failed')):
            with self.assertRaisesRegex(OSError, 'backup write failed'):
                mod.provision(**self.base_kwargs())
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assert_stage_clean(self.backups)
        self.assert_stage_clean(self.cache)

    def test_backup_verification_failure_preserves_target(self):
        self.target.write_bytes(b'old')
        hash_fd = mod._hash_fd
        def corrupt(fd, *args, **kwargs):
            digest, size = hash_fd(fd, *args, **kwargs)
            if os.fstat(fd).st_mode & 0o777 == 0o600:
                return '0' * 64, size
            return digest, size
        with mock.patch.object(mod, '_hash_fd', corrupt):
            with self.assertRaisesRegex(mod.ProvisionError, 'backup copy failed'):
                mod.provision(**self.base_kwargs())
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assertEqual(list(self.backups.iterdir()), [])

    def test_backup_rename_failure_preserves_target(self):
        self.target.write_bytes(b'old')
        with mock.patch.object(mod, '_renameat2', side_effect=OSError('backup rename failed')):
            with self.assertRaisesRegex(OSError, 'backup rename failed'):
                mod.provision(**self.base_kwargs())
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assertEqual(list(self.backups.iterdir()), [])

    def test_publication_failure_retains_verified_backup(self):
        self.target.write_bytes(b'old')
        rename = mod._renameat2
        def fail(srcfd, src, dstfd, dst, flags):
            if flags == mod._RENAME_EXCHANGE:
                raise OSError('publication failed')
            return rename(srcfd, src, dstfd, dst, flags)
        with mock.patch.object(mod, '_renameat2', fail):
            with self.assertRaisesRegex(OSError, 'publication failed'):
                mod.provision(**self.base_kwargs())
        self.assertEqual(self.target.read_bytes(), b'old')
        self.assertEqual([p.read_bytes() for p in self.backups.iterdir()], [b'old'])
        self.assert_stage_clean(self.cache)

    def test_concurrent_target_creation_is_preserved(self):
        stage = mod._stage_binary
        def appear(*args):
            result = stage(*args)
            self.target.write_bytes(b'concurrent')
            return result
        with mock.patch.object(mod, '_stage_binary', appear):
            with self.assertRaisesRegex(mod.ProvisionError, 'target appeared'):
                mod.provision(**self.base_kwargs())
        self.assertEqual(self.target.read_bytes(), b'concurrent')

    def test_fifo_target_rejected_without_blocking(self):
        os.mkfifo(self.target)
        with self.assertRaisesRegex(mod.ProvisionError, 'not a regular file'):
            mod.provision(**self.base_kwargs())

    def test_input_limits(self):
        for limits, message in (({'max_archive_bytes': 1}, 'archive size'),
                                ({'max_member_bytes': 1}, 'member size')):
            with self.subTest(limits=limits):
                with self.assertRaisesRegex(mod.ProvisionError, message):
                    mod.provision(**self.base_kwargs(), **limits)
                self.assertFalse(self.target.exists())

    def test_archive_consumes_verified_snapshot(self):
        read_member = mod._read_pinned_member
        def mutate(stream, *args):
            self.archive.write_bytes(b'changed after digest verification')
            return read_member(stream, *args)
        with mock.patch.object(mod, '_read_pinned_member', mutate):
            mod.provision(**self.base_kwargs())
        self.assertEqual(sha256(self.target.read_bytes()), PINNED_BINARY_SHA)

    @unittest.skipUnless(os.geteuid() == 0, 'requires root for real uid boundary')
    def test_root_private_stage_resists_cache_owner(self):
        import grp
        import pwd
        uid, gid = unprivileged_identity()
        # Provision's default owner is 'ocdev', which need not exist on CI.
        # Pass the fixture owner explicitly so the published target is owned
        # by the hostile cache owner, while staging stays root-owned/private.
        account = pwd.getpwuid(uid)
        group = grp.getgrgid(gid).gr_name
        self.root.chmod(0o755)
        os.chown(self.cache, uid, gid)
        stage = mod._stage_binary
        def attack(*args):
            fd, name = stage(*args)
            info = os.fstat(fd)
            self.assertEqual(os.stat('rg', dir_fd=fd).st_uid, 0)
            self.assertEqual((info.st_uid, info.st_mode & 0o777), (0, 0o700))
            # The cache owner cannot traverse the private stage, alter its file,
            # or replace its entry in the trusted staging parent.
            script = """import os,sys
p=sys.argv[1]
for action in (lambda: open(p+'/rg','wb'), lambda: os.unlink(p+'/rg')):
    try: action()
    except PermissionError: pass
    else: raise AssertionError('private stage accessible')
try: os.rename(p,p+'.moved')
except PermissionError: pass
else: raise AssertionError('trusted staging parent accessible')
"""
            def demote():
                os.setgroups([])
                os.setgid(gid)
                os.setuid(uid)
            parent = Path(os.readlink(f'/proc/self/fd/{args[0]}'))
            subprocess.run([sys.executable, '-c', script, str(parent / name)],
                           preexec_fn=demote, check=True)
            return fd, name
        kwargs = self.base_kwargs()
        kwargs.update(do_chown=True, owner=account.pw_name, group=group)
        with mock.patch.object(mod, '_stage_binary', attack):
            mod.provision(**kwargs)
        self.assertEqual(sha256(self.target.read_bytes()), PINNED_BINARY_SHA)
        self.assertEqual((self.target.stat().st_uid, self.target.stat().st_gid), (uid, gid))
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o755)

    def test_real_unprivileged_scratch(self):
        """Run the unmodified provisioner guard as a real non-root identity.

        Root builds a chroot fixture while still root, calls the already
        imported module from the demoted child, and reports the result through
        a pipe with a bounded wait. Non-root runners are already unprivileged
        and use a normal subprocess with relative paths inside the fixture.
        No production guard is patched and no pre-existing parent is chmodded.
        """
        uid, gid = unprivileged_identity()
        runner_is_root = os.geteuid() == 0
        private = self.root / 'private'           # mode 0700, runner-owned
        private.mkdir(mode=0o700)
        fixture = private / 'chroot'              # becomes '/' in the child
        fixture.mkdir(mode=0o755)
        archive = fixture / 'ripgrep.tar.gz'
        shutil.copyfile(ACTIVE_ARCHIVE, archive)
        cache = fixture / 'cache-bin'
        cache.mkdir(mode=0o755)
        backups = fixture / 'backups'
        backups.mkdir(mode=0o700)
        target = cache / 'rg'
        module = fixture / 'provision.py'
        shutil.copyfile(MODULE_PATH, module)
        module.chmod(0o755)
        # Negative control: a mode-000 file is unreadable even by its owner.
        secret = fixture / 'unreadable'
        secret.write_bytes(b'never-read')
        secret.chmod(0o000)
        for path in (fixture, archive, cache, backups, module, secret):
            os.chown(path, uid, gid)

        if not runner_is_root:
            with self.assertRaises(PermissionError):
                secret.read_bytes()
            result = subprocess.run(
                [sys.executable, module.name, '--archive', archive.name,
                 '--target', str(Path(cache.name) / target.name),
                 '--backup-dir', backups.name, '--no-chown'],
                cwd=fixture, capture_output=True, text=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(target.stat().st_uid, uid)
            self.assertEqual(sha256(target.read_bytes()), PINNED_BINARY_SHA)
            return

        read_fd, write_fd = os.pipe()
        pid = os.fork()
        if pid == 0:                             # child: root until demotion
            os.close(read_fd)
            try:
                os.chroot(fixture)
                os.chdir('/')
                os.setgroups([])
                os.setgid(gid)
                os.setuid(uid)
                if os.geteuid() != uid or os.geteuid() == 0:
                    raise AssertionError('child is not unprivileged')
                try:
                    with open('/unreadable', 'rb'):
                        pass
                except PermissionError:
                    pass
                else:
                    raise AssertionError('mode-000 fixture was readable')
                outcome = mod.provision(archive=Path('/ripgrep.tar.gz'),
                                        target=Path('/cache-bin/rg'),
                                        backup_dir=Path('/backups'),
                                        do_chown=False)
                info = os.stat('/cache-bin/rg')
                payload = dict(action=outcome.action, uid=info.st_uid,
                               gid=info.st_gid,
                               sha=sha256(Path('/cache-bin/rg').read_bytes()))
                os.write(write_fd, json.dumps(payload).encode('utf-8'))
                os.close(write_fd)
                os._exit(0)
            except BaseException as exc:         # report through the pipe
                try:
                    os.write(write_fd, json.dumps({'error': repr(exc)}).encode())
                except OSError:
                    pass
                os.close(write_fd)
                os._exit(1)

        os.close(write_fd)
        data = b''
        deadline = time.monotonic() + 20
        try:
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    os.kill(pid, signal.SIGKILL)
                    os.waitpid(pid, 0)
                    self.fail('unprivileged child exceeded bounded wait')
                ready, _, _ = select.select([read_fd], [], [], min(remaining, 0.5))
                if not ready:
                    continue
                chunk = os.read(read_fd, 4096)
                if not chunk:
                    break
                data += chunk
        finally:
            os.close(read_fd)
        _, status = os.waitpid(pid, 0)
        payload = json.loads(data)
        self.assertEqual(os.waitstatus_to_exitcode(status), 0, payload)
        self.assertNotIn('error', payload, payload)
        self.assertEqual(payload['action'], 'installed')
        self.assertEqual(payload['uid'], uid)
        self.assertEqual(payload['gid'], gid)
        self.assertNotEqual(payload['uid'], 0)
        self.assertEqual(payload['sha'], PINNED_BINARY_SHA)
        self.assertEqual(target.stat().st_uid, uid)
        self.assertEqual(sha256(target.read_bytes()), PINNED_BINARY_SHA)


if __name__ == '__main__':
    unittest.main(verbosity=2)
