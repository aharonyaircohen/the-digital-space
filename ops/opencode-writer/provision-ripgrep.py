#!/usr/bin/env python3
"""Offline provisioning of the exact rg binary the installed OpenCode resolver uses.

The resolver looks for ``rg`` on PATH, then at ``${cache.bin}/rg``. Its fallback
downloads a pinned archive and expands it with native tar, which fails under the
unchanged RestrictSUIDSGID sandbox because GNU tar's openat2 is denied with ENOSYS.
This module never downloads, never spawns commands and never expands directories:
it validates the pinned archive digest, streams only the pinned regular member with
Python tarfile, validates that member's digest, and publishes it atomically at the
resolver's cache location. The sandbox, services and provider settings are untouched.

Root publication never trusts a mutable cache pathname after validation. The target,
archive and backup directories are traversed with ``O_NOFOLLOW`` directory
descriptors; staging uses a private 0700 directory on the target filesystem and
every file, mode, ownership and rename operation is descriptor based. The pinned
bytes stay in that private directory until the atomic rename. An existing target is
exchanged atomically and only retired after the swapped-out inode is verified
against the bytes already backed up.

The public entry point is :func:`provision`; the CLI defaults to the real root
installation paths but accepts explicit archive/target/backup-dir for isolated use.
"""
from __future__ import annotations

import argparse
import ctypes
import errno
import grp
import hashlib
import hmac
import io
import os
from pathlib import Path, PurePosixPath
import pwd
import secrets
import stat
import sys
import tarfile
import time
from dataclasses import dataclass

# Pinned from the installed OpenCode resolver and the retained cached archive.
# Production inputs stay pinned; synthetic unit tests patch module constants.
ARCHIVE_SHA256 = '1c9297be4a084eea7ecaedf93eb03d058d6faae29bbc57ecdaf5063921491599'
BINARY_SHA256 = 'ebeaf56f8a25e102e9419933423738b3a2a613a444fd749d695e15eba53f71f2'
MEMBER_NAME = 'ripgrep-15.1.0-x86_64-unknown-linux-musl/rg'

DEFAULT_CACHE_BIN = Path('/home/ocdev/.cache/opencode/bin')
DEFAULT_ARCHIVE = DEFAULT_CACHE_BIN / 'ripgrep-15.1.0-x86_64-unknown-linux-musl.tar.gz'
DEFAULT_TARGET = DEFAULT_CACHE_BIN / 'rg'
DEFAULT_OWNER = 'ocdev'
DEFAULT_GROUP = 'ocdev'

EXECUTABLE_MODE = 0o755
BACKUP_MODE = 0o600
STAGING_MODE = 0o700
MAX_ARCHIVE_BYTES = 128 * 1024 * 1024
MAX_MEMBER_BYTES = 64 * 1024 * 1024
MAX_TARGET_BYTES = 64 * 1024 * 1024
MAX_ARCHIVE_MEMBERS = 2048
_CHUNK = 1 << 20

_O_DIRECTORY = os.O_DIRECTORY
_O_NOFOLLOW = os.O_NOFOLLOW
_O_CLOEXEC = os.O_CLOEXEC
_RENAME_NOREPLACE = 1
_RENAME_EXCHANGE = 2
_LIBC = ctypes.CDLL(None, use_errno=True)


class ProvisionError(RuntimeError):
    """Fail-closed rejection of an unsafe archive, member or destination."""


class _RetainedStaging(ProvisionError):
    """Publication failed and the exchanged-out inode remains in private staging."""


@dataclass(frozen=True)
class ProvisionResult:
    """Outcome of one provisioning attempt."""

    target: Path
    action: str  # 'installed', 'replaced' or 'unchanged'
    binary_sha256: str
    backup: Path | None = None


# ---------------------------------------------------------------------------
# Descriptor-based filesystem primitives
# ---------------------------------------------------------------------------

class _Directory:
    """Pin every nofollow hop; identity checks report moved paths, not secure I/O.

    All mutations use fd, even if a hostile owner substitutes a pathname between
    checks. Retained ancestor descriptors let us detect ancestor renames too.
    """

    def __init__(self, path: Path, label: str):
        self.path, self.label = path, label
        self.fds = []
        self.links = []
        absolute = Path(os.path.abspath(path))
        try:
            self.fds.append(os.open('/', os.O_RDONLY | _O_DIRECTORY | _O_CLOEXEC))
            for part in absolute.parts[1:]:
                parent = self.fds[-1]
                child = os.open(part, os.O_RDONLY | _O_DIRECTORY | _O_NOFOLLOW
                                | _O_CLOEXEC, dir_fd=parent)
                self.fds.append(child)
                self.links.append((parent, part, child))
            self.fd = self.fds[-1]
            if os.fstat(self.fd).st_mode & (stat.S_IWGRP | stat.S_IWOTH):
                raise ProvisionError(f'{label} is group/world writable: {path}')
            self.check()
        except BaseException as exc:
            self.close()
            if isinstance(exc, OSError):
                raise ProvisionError(f'{label} follows a symlink or is not a directory: {path}') from exc
            raise

    def check(self):
        for parent, name, child in self.links:
            try:
                entry = os.stat(name, dir_fd=parent, follow_symlinks=False)
            except FileNotFoundError:
                entry = None
            pinned = os.fstat(child)
            if entry is None or (entry.st_dev, entry.st_ino) != (pinned.st_dev, pinned.st_ino):
                raise ProvisionError(f'{self.label} path no longer names pinned directory: {self.path}')

    def staging_parent(self):
        """Use a caller-owned ancestor on this filesystem, outside owner control."""
        device = os.fstat(self.fd).st_dev
        for fd in reversed(self.fds):
            info = os.fstat(fd)
            if (info.st_dev == device and info.st_uid == os.geteuid()
                    and not info.st_mode & (stat.S_IWGRP | stat.S_IWOTH)):
                return fd
        raise ProvisionError('no trusted same-filesystem staging parent')

    def close(self):
        for fd in reversed(self.fds):
            os.close(fd)
        self.fds.clear()


def _open_regular(name: str, dir_fd: int, label: str) -> int | None:
    """Open one regular file below *dir_fd* without following a final symlink."""
    try:
        fd = os.open(name, os.O_RDONLY | os.O_NONBLOCK | _O_NOFOLLOW | _O_CLOEXEC, dir_fd=dir_fd)
    except FileNotFoundError:
        return None
    except OSError as exc:
        if exc.errno == errno.ELOOP:
            raise ProvisionError(f'{label} is not a regular file: {name}') from None
        raise
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        raise ProvisionError(f'{label} is not a regular file: {name}')
    return fd


def _same_inode(left_fd: int, right_fd: int) -> bool:
    left = os.fstat(left_fd)
    right = os.fstat(right_fd)
    return (left.st_dev, left.st_ino) == (right.st_dev, right.st_ino)


def _bounded_chunks(fd: int, max_bytes: int, label: str):
    """Reject oversized files before I/O and growth before yielding excess bytes."""
    size = os.fstat(fd).st_size
    if size > max_bytes:
        raise ProvisionError(f'{label} size out of bounds: {size} (limit {max_bytes})')
    consumed = 0
    while True:
        # One overflow byte distinguishes exact-limit EOF from concurrent growth.
        chunk = os.read(fd, min(_CHUNK, max_bytes - consumed + 1))
        if not chunk:
            return
        consumed += len(chunk)
        if consumed > max_bytes:
            raise ProvisionError(f'{label} size out of bounds while reading (limit {max_bytes})')
        yield chunk


def _hash_fd(fd: int, max_bytes: int | None = None,
             label: str = 'file') -> tuple[str, int]:
    """Hash bounded bytes reachable from *fd*, then rewind it even on failure."""
    if max_bytes is None:
        max_bytes = MAX_TARGET_BYTES
    os.lseek(fd, 0, os.SEEK_SET)
    digest = hashlib.sha256()
    consumed = 0
    try:
        for chunk in _bounded_chunks(fd, max_bytes, label):
            digest.update(chunk)
            consumed += len(chunk)
        return digest.hexdigest(), consumed
    finally:
        os.lseek(fd, 0, os.SEEK_SET)


def _write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        written = os.write(fd, view)
        if written <= 0:
            raise ProvisionError('short write while staging')
        view = view[written:]


def _fsync_fd(fd: int) -> None:
    try:
        os.fsync(fd)
    except OSError as exc:
        if exc.errno != errno.EINVAL:  # some filesystems cannot fsync directories
            raise


def _set_ownership_fd(fd: int, uid: int | None, gid: int | None) -> None:
    if uid is not None and gid is not None:
        os.fchown(fd, uid, gid)


def _renameat2(src_dir_fd: int, src_name: str, dst_dir_fd: int, dst_name: str,
               flags: int) -> None:
    """Atomic rename relative to pinned descriptors (NOREPLACE or EXCHANGE)."""
    function = getattr(_LIBC, 'renameat2', None)
    if function is None:
        raise ProvisionError('renameat2 is unavailable; refusing unsafe publication')
    function.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int,
                         ctypes.c_char_p, ctypes.c_uint]
    function.restype = ctypes.c_int
    if function(src_dir_fd, os.fsencode(src_name), dst_dir_fd,
                os.fsencode(dst_name), flags) != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def _make_private_directory(parent_fd: int, prefix: str) -> tuple[int, str]:
    """Create and pin a private 0700 staging directory owned by the caller."""
    for _ in range(128):
        name = f'.{prefix}-{secrets.token_hex(8)}'
        try:
            os.mkdir(name, STAGING_MODE, dir_fd=parent_fd)
            break
        except FileExistsError:
            continue
    else:
        raise ProvisionError('could not allocate a private staging directory')
    fd = os.open(name, os.O_RDONLY | _O_DIRECTORY | _O_NOFOLLOW | _O_CLOEXEC,
                 dir_fd=parent_fd)
    try:
        info = os.fstat(fd)
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid():
            raise ProvisionError('staging directory is not private to the caller')
        os.fchmod(fd, STAGING_MODE)
        return fd, name
    except BaseException:
        os.close(fd)
        try:
            os.rmdir(name, dir_fd=parent_fd)
        except OSError:
            pass
        raise


def _remove_private_directory(parent_fd: int, name: str, dir_fd: int) -> None:
    """Remove the staging entry only if it still names the pinned inode."""
    try:
        entry = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
    except FileNotFoundError:
        return
    pinned = os.fstat(dir_fd)
    if (entry.st_dev, entry.st_ino) != (pinned.st_dev, pinned.st_ino):
        return  # the entry was substituted; never delete someone else's directory
    try:
        os.rmdir(name, dir_fd=parent_fd)
    except OSError:
        pass  # non-empty or already gone; a private empty leftover is harmless


def _discard_staged_file(stage_fd: int, name: str = 'rg') -> None:
    try:
        os.unlink(name, dir_fd=stage_fd)
    except FileNotFoundError:
        pass


# ---------------------------------------------------------------------------
# Archive and member validation
# ---------------------------------------------------------------------------

def _validate_member_name(name: str) -> None:
    """Reject absolute, parent-traversal and non-canonical member names."""
    if not isinstance(name, str) or not name or '\\' in name:
        raise ProvisionError(f'rejected member name: {name!r}')
    path = PurePosixPath(name)
    if path.is_absolute() or '..' in path.parts or str(path) != name:
        raise ProvisionError(f'unsafe member path traversal: {name!r}')


def _read_pinned_member(archive_stream, member_name: str, expected_sha: str,
                        max_member_bytes: int) -> bytes:
    """Return exactly one validated regular member, without expanding others."""
    expected_sha = expected_sha.lower()
    found: bytes | None = None
    with tarfile.open(fileobj=archive_stream, mode='r:gz') as tar:
        for count, member in enumerate(tar, start=1):
            if count > MAX_ARCHIVE_MEMBERS:
                raise ProvisionError(f'archive has more than {MAX_ARCHIVE_MEMBERS} members')
            if member.name != member_name:
                continue  # unrelated entries are never expanded
            if found is not None:
                raise ProvisionError(f'duplicate archive member: {member_name!r}')
            _validate_member_name(member.name)
            if (not member.isfile() or member.islnk() or member.issym()
                    or member.isdev() or member.isdir()):
                raise ProvisionError(f'archive member is not a regular file: {member_name!r}')
            if member.size <= 0 or member.size > max_member_bytes:
                raise ProvisionError(f'archive member size out of bounds: {member.size}')
            stream = tar.extractfile(member)
            if stream is None:
                raise ProvisionError(f'cannot stream archive member: {member_name!r}')
            digest = hashlib.sha256()
            data = bytearray()
            with stream:
                while len(data) < member.size:
                    chunk = stream.read(min(_CHUNK, member.size - len(data)))
                    if not chunk:
                        break
                    data.extend(chunk)
                    digest.update(chunk)
                if stream.read(1):
                    raise ProvisionError('archive member exceeds its declared size')
            if len(data) != member.size:
                raise ProvisionError('archive member truncated')
            found = bytes(data)
            if not hmac.compare_digest(digest.hexdigest(), expected_sha):
                raise ProvisionError('archive member SHA256 mismatch')
    if found is None:
        raise ProvisionError(f'archive member missing: {member_name!r}')
    return found


def _read_validated_archive(archive: Path, expected_sha: str,
                            max_archive_bytes: int,
                            member_name: str, expected_binary_sha: str,
                            max_member_bytes: int) -> bytes:
    """Read once into an immutable snapshot, verify it, then parse that snapshot."""
    archive_dir = _Directory(archive.parent, 'archive directory')
    archive_dir_fd = archive_dir.fd
    archive_fd: int | None = None
    try:
        archive_fd = _open_regular(archive.name, archive_dir_fd, 'archive')
        if archive_fd is None:
            raise ProvisionError(f'archive must be an existing regular file: {archive}')
        info = os.fstat(archive_fd)
        if not 0 < info.st_size <= max_archive_bytes:
            raise ProvisionError(f'archive size out of bounds: {info.st_size}')
        # Snapshot once into immutable bytes: tar consumes exactly the bytes whose
        # digest was checked, even if the cache owner mutates the source inode.
        data = b''.join(_bounded_chunks(archive_fd, max_archive_bytes, 'archive'))
        if not 0 < len(data) <= max_archive_bytes:
            raise ProvisionError('archive size out of bounds while reading')
        if not hmac.compare_digest(hashlib.sha256(data).hexdigest(), expected_sha):
            raise ProvisionError('archive SHA256 mismatch')
        return _read_pinned_member(io.BytesIO(data), member_name, expected_binary_sha,
                                   max_member_bytes)
    finally:
        if archive_fd is not None:
            os.close(archive_fd)
        archive_dir.close()


# ---------------------------------------------------------------------------
# Staging, backup and publication
# ---------------------------------------------------------------------------

def _stage_binary(staging_parent_fd: int, data: bytes, expected_sha: str) -> tuple[int, str]:
    """Write verified bytes into a private descriptor-pinned staging directory."""
    stage_fd, stage_name = _make_private_directory(staging_parent_fd, 'rg.stage')
    file_fd: int | None = None
    try:
        file_fd = os.open('rg', os.O_RDWR | os.O_CREAT | os.O_EXCL | _O_NOFOLLOW
                          | _O_CLOEXEC, 0o600, dir_fd=stage_fd)
        _write_all(file_fd, data)
        os.fsync(file_fd)
        os.fchmod(file_fd, EXECUTABLE_MODE)
        staged_sha, consumed = _hash_fd(file_fd, len(data), 'staged binary')
        if consumed != len(data) or not hmac.compare_digest(staged_sha, expected_sha):
            raise ProvisionError('staged binary failed hash verification')
        return stage_fd, stage_name
    except BaseException:
        if file_fd is not None:
            os.close(file_fd)
            file_fd = None
        _discard_staged_file(stage_fd)
        _remove_private_directory(staging_parent_fd, stage_name, stage_fd)
        os.close(stage_fd)
        raise
    finally:
        if file_fd is not None:
            os.close(file_fd)


def _backup_target(target_fd: int, target_name: str, backup_dir_fd: int,
                   old_sha: str, uid: int | None, gid: int | None,
                   staging_parent_fd: int) -> str:
    """Copy the retiring inode through descriptors and publish a verified backup."""
    stamp = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
    final_name = f'{target_name}.backup.{stamp}.{os.getpid()}.{old_sha[:12]}'
    stage_fd, stage_name = _make_private_directory(staging_parent_fd, 'rg.backup')
    file_fd: int | None = None
    published = False
    try:
        file_fd = os.open('backup', os.O_RDWR | os.O_CREAT | os.O_EXCL | _O_NOFOLLOW
                          | _O_CLOEXEC, 0o600, dir_fd=stage_fd)
        os.lseek(target_fd, 0, os.SEEK_SET)
        for chunk in _bounded_chunks(target_fd, MAX_TARGET_BYTES, 'backup source'):
            _write_all(file_fd, chunk)
        os.fsync(file_fd)
        copied_sha, _ = _hash_fd(file_fd, label='backup copy')
        if not hmac.compare_digest(copied_sha, old_sha):
            raise ProvisionError('backup copy failed hash verification')
        os.fchmod(file_fd, BACKUP_MODE)
        _set_ownership_fd(file_fd, uid, gid)
        os.fsync(file_fd)
        _renameat2(stage_fd, 'backup', backup_dir_fd, final_name, _RENAME_NOREPLACE)
        published = True
        _fsync_fd(backup_dir_fd)
        return final_name
    finally:
        if file_fd is not None:
            os.close(file_fd)
        if not published:
            _discard_staged_file(stage_fd, 'backup')
        _remove_private_directory(staging_parent_fd, stage_name, stage_fd)
        os.close(stage_fd)


def _publish(target_dir_fd: int, target_name: str, stage_fd: int,
             old_fd: int | None, old_sha: str | None,
             destination: _Directory, uid: int | None, gid: int | None) -> None:
    """Atomically install the pinned staged inode without losing an existing target.

    A new target uses RENAME_NOREPLACE, so a concurrently created file is never
    overwritten. An existing target is atomically exchanged; the swapped-out inode
    is then verified against the already-backed-up inode and either retired or
    exchanged back. The private staging directory pins it throughout.
    """
    destination.check()
    # Keep the stage root-owned through preparation. Only this final handoff
    # changes file ownership, while the parent remains private and root-owned.
    staged_file = _open_regular('rg', stage_fd, 'staged binary')
    if staged_file is None:
        raise ProvisionError('staged binary missing')
    try:
        _set_ownership_fd(staged_file, uid, gid)
        os.fsync(staged_file)
    finally:
        os.close(staged_file)
    if old_fd is None:
        try:
            _renameat2(stage_fd, 'rg', target_dir_fd, target_name, _RENAME_NOREPLACE)
        except OSError as exc:
            if exc.errno in (errno.EEXIST, errno.ENOTEMPTY):
                raise ProvisionError(
                    'target appeared during provisioning; refusing to overwrite it') from None
            raise
        destination.check()
        return

    _renameat2(stage_fd, 'rg', target_dir_fd, target_name, _RENAME_EXCHANGE)
    swapped_fd: int | None = None
    verified = False
    failure: BaseException | None = None
    try:
        swapped_fd = _open_regular('rg', stage_fd, 'swapped target')
        if swapped_fd is not None:
            swapped_sha, _ = _hash_fd(swapped_fd, label='retired target')
            verified = (_same_inode(swapped_fd, old_fd)
                        and hmac.compare_digest(swapped_sha, old_sha))
    except BaseException as exc:  # restored below before being re-raised
        failure = exc
    finally:
        if swapped_fd is not None:
            os.close(swapped_fd)

    try:
        destination.check()
    except ProvisionError as exc:
        verified = False
        failure = exc

    if not verified:
        try:
            _renameat2(stage_fd, 'rg', target_dir_fd, target_name, _RENAME_EXCHANGE)
        except OSError as restore_error:
            raise _RetainedStaging(
                'target changed during publication; original retained in private '
                f'staging because restore failed: {restore_error}') from None
        if failure is not None:
            raise failure
        raise ProvisionError('target changed during publication; restored original')

    try:
        # The exchanged-out inode is exactly the one already preserved as a backup.
        os.unlink('rg', dir_fd=stage_fd)
    except OSError as exc:
        raise _RetainedStaging(
            'publication succeeded but the exchanged-out target could not be retired '
            f'from private staging: {exc}') from None


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def provision(archive: Path | None = None, target: Path | None = None,
              backup_dir: Path | None = None, *, owner: str = DEFAULT_OWNER,
              group: str = DEFAULT_GROUP,
              max_archive_bytes: int = MAX_ARCHIVE_BYTES,
              max_member_bytes: int = MAX_MEMBER_BYTES,
              do_chown: bool | None = None) -> ProvisionResult:
    """Validate, stage and atomically publish the pinned rg binary.

    ``do_chown`` defaults to root-only: an unprivileged scratch caller can use
    explicit paths without touching the real installation or needing chown.
    """
    archive = Path(archive) if archive is not None else DEFAULT_ARCHIVE
    target = Path(target) if target is not None else DEFAULT_TARGET
    backup_dir = Path(backup_dir) if backup_dir is not None else target.parent
    member_name = MEMBER_NAME
    expected_archive_sha = ARCHIVE_SHA256
    expected_binary_sha = BINARY_SHA256
    if do_chown is None:
        do_chown = os.geteuid() == 0
    uid = gid = None
    if do_chown:
        uid = pwd.getpwnam(owner).pw_uid
        gid = grp.getgrnam(group).gr_gid

    if not target.name or target.name in ('.', '..'):
        raise ProvisionError(f'invalid target name: {target}')

    binary = _read_validated_archive(archive, expected_archive_sha, max_archive_bytes,
                                    member_name, expected_binary_sha, max_member_bytes)

    destination = _Directory(target.parent, 'target directory')
    target_dir_fd = destination.fd
    old_fd: int | None = None
    stage_fd: int | None = None
    stage_name: str | None = None
    backup_path: Path | None = None
    try:
        staging_parent_fd = destination.staging_parent()
        old_fd = _open_regular(target.name, target_dir_fd, 'target')
        old_sha: str | None = None
        if old_fd is not None:
            info = os.fstat(old_fd)
            old_sha, _ = _hash_fd(old_fd, label='existing target')
            mode_ok = stat.S_IMODE(info.st_mode) == EXECUTABLE_MODE
            owner_ok = (not do_chown or (info.st_uid == uid and info.st_gid == gid))
            if (hmac.compare_digest(old_sha, expected_binary_sha)
                    and mode_ok and owner_ok):
                destination.check()
                return ProvisionResult(target, 'unchanged', expected_binary_sha)

        backup_directory = None
        backup_dir_fd: int | None = None
        try:
            if old_fd is not None:
                backup_directory = _Directory(backup_dir, 'backup directory')
                backup_dir_fd = backup_directory.fd
                backup_name = _backup_target(old_fd, target.name, backup_dir_fd,
                                             old_sha, uid, gid,
                                             backup_directory.staging_parent())
                backup_path = backup_dir / backup_name
                backup_directory.check()

            stage_fd, stage_name = _stage_binary(staging_parent_fd, binary,
                                                 expected_binary_sha)
            retain_staging = False
            try:
                _publish(target_dir_fd, target.name, stage_fd, old_fd, old_sha,
                         destination, uid, gid)
            except _RetainedStaging:
                retain_staging = True
                raise
            finally:
                if not retain_staging:
                    _discard_staged_file(stage_fd)
                if stage_name is not None:
                    _remove_private_directory(staging_parent_fd, stage_name, stage_fd)
                os.close(stage_fd)
                stage_fd = None
            _fsync_fd(target_dir_fd)
            destination.check()
            return ProvisionResult(target, 'replaced' if old_fd is not None else 'installed',
                                   expected_binary_sha, backup_path)
        finally:
            if backup_dir_fd is not None:
                backup_directory.close()
    finally:
        if stage_fd is not None:
            _discard_staged_file(stage_fd)
            if stage_name is not None:
                _remove_private_directory(staging_parent_fd, stage_name, stage_fd)
            os.close(stage_fd)
        if old_fd is not None:
            os.close(old_fd)
        destination.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--archive', type=Path, help='pinned source archive (default: real cache)')
    parser.add_argument('--target', type=Path, help='installation path (default: real cache rg)')
    parser.add_argument('--backup-dir', type=Path, help='backup location (default: target directory)')
    parser.add_argument('--owner', default=DEFAULT_OWNER, help='installed file owner')
    parser.add_argument('--group', default=DEFAULT_GROUP, help='installed file group')
    parser.add_argument('--no-chown', action='store_true', help='skip ownership changes (scratch use)')
    args = parser.parse_args(argv)
    # The default real target is a root installation; never let a scratch
    # invocation accidentally write to it with the wrong ownership.
    if args.target is None and os.geteuid() != 0:
        print('provision-ripgrep: real target requires root; pass --target for scratch use',
              file=sys.stderr)
        return 1
    try:
        result = provision(archive=args.archive, target=args.target,
                           backup_dir=args.backup_dir, owner=args.owner,
                           group=args.group,
                           do_chown=False if args.no_chown else None)
    except (ProvisionError, OSError, KeyError) as exc:
        print(f'provision-ripgrep: {exc}', file=sys.stderr)
        return 1
    suffix = f' backup={result.backup}' if result.backup else ''
    print(f'{result.action}: {result.target} sha256={result.binary_sha256}{suffix}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
