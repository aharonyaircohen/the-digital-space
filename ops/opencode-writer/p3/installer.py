#!/usr/bin/env python3
"""Root installer worker. Production paths are fixed; tests inject dependencies into APIs."""
import datetime
import hashlib
import fcntl
from contextlib import contextmanager
import importlib.util
import json
import os
import pwd
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path
from zoneinfo import ZoneInfo

SOURCE = Path(__file__).resolve().parents[1]
PREFIX = Path('ops/opencode-writer')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def stream_digest(stream):
    value = hashlib.sha256()
    while chunk := stream.read(1024 * 1024):
        value.update(chunk)
    return value.hexdigest()


def file_digest(path):
    with path.open('rb') as stream:
        return stream_digest(stream)


def git(repo, *args):
    return subprocess.check_output(['git', '-C', str(repo), *args], stderr=subprocess.STDOUT)


def verify_source(source, expected):
    repo = source.parents[1]
    if not re.fullmatch('[0-9a-f]{40}', expected):
        raise ValueError('expected full develop sha required')
    for ref in ('HEAD', 'refs/heads/develop', 'refs/remotes/origin/develop'):
        if git(repo, 'rev-parse', ref).decode().strip() != expected:
            raise ValueError('HEAD, local develop and origin/develop must match expected develop commit')
    if git(repo, 'status', '--porcelain', '--untracked-files=all').strip():
        raise ValueError('source must be clean (including untracked files)')
    tracked = git(repo, 'ls-tree', '-r', '-z', expected, '--', str(PREFIX)).split(b'\0')
    files = {}
    for entry in filter(None, tracked):
        meta, name = entry.split(b'\t')
        mode, kind, oid = meta.split()
        if kind != b'blob' or mode not in (b'100644', b'100755'):
            raise ValueError('source contains nonregular tracked entry')
        relative = Path(os.fsdecode(name)).relative_to(PREFIX)
        content = git(repo, 'cat-file', 'blob', oid.decode())
        if (source / relative).is_symlink() or (source / relative).read_bytes() != content:
            raise ValueError('source bytes mismatch')
        files[str(relative)] = content
    return files


def safe_path(path, *, target=True):
    """Install roots are root controlled; reject all symbolic and writable ancestors."""
    path = Path(path)
    for parent in reversed(path.parents):
        st = parent.lstat()
        if not stat.S_ISDIR(st.st_mode) or st.st_uid != 0 or st.st_mode & 0o022:
            raise ValueError(f'unsafe root-controlled ancestor: {parent}')
    if path.exists() or path.is_symlink():
        st = path.lstat()
        expected = stat.S_ISREG(st.st_mode) if target else stat.S_ISDIR(st.st_mode)
        if not expected or st.st_nlink != 1 and target or not target and (st.st_uid != 0 or st.st_mode & 0o022):
            raise ValueError(f'unsafe target: {path}')


def atomic(path, data, mode, uid, gid, *, validate=safe_path):
    validate(path)
    publish_bytes(path, data, mode, uid, gid)


def open_parent(path):
    fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for part in path.absolute().parts[1:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def read_regular(path):
    parent = open_parent(path)
    try:
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    finally:
        os.close(parent)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(stream.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1:
            raise ValueError('backup target must be a regular single-link file')
        return stream.read(), st


class Transaction:
    def __init__(self, backup, *, validate=safe_path, publish=atomic):
        self.backup = backup
        self.validate, self.publish = validate, publish
        self.entries = []
        self.backup.mkdir(mode=0o700)

    def save(self, path):
        self.validate(path)
        entry = {'path': str(path), 'absent': False}
        try:
            data, st = read_regular(path)
        except FileNotFoundError:
            entry['absent'] = True
        if not entry['absent']:
            name = f'{len(self.entries):04}.backup'
            backup = self.backup / name
            with backup.open('xb') as stream:
                os.fchmod(stream.fileno(), 0o600)
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            if digest(backup.read_bytes()) != digest(data):
                raise ValueError('backup verification failed')
            entry.update(backup=name, sha256=digest(data), mode=stat.S_IMODE(st.st_mode),
                         uid=st.st_uid, gid=st.st_gid)
        self.entries.append(entry)
        manifest = self.backup / 'manifest.json'
        self.publish(manifest, (json.dumps(self.entries, indent=2) + '\n').encode(), 0o600,
                     os.geteuid(), os.getegid())
        return entry

    def replace(self, entry, data, *, mode=0o755, uid=0, gid=0):
        if not entry['absent']:
            mode, uid, gid = (entry[key] for key in ('mode', 'uid', 'gid'))
        self.publish(Path(entry['path']), data, mode, uid, gid)
        if digest(read_regular(Path(entry['path']))[0]) != digest(data):
            raise ValueError('installed hash mismatch')


def in_window(now):
    # Numeric minutes, no shell octal interpretation at 0400/0408/0409.
    minutes = now.hour * 60 + now.minute
    return 3 * 60 + 45 <= minutes <= 4 * 60 + 30


def guard(now=None, units=None):
    now = now or datetime.datetime.now(ZoneInfo('Asia/Jerusalem'))
    if in_window(now):
        raise ValueError('backup exclusion window 03:45–04:30 Asia/Jerusalem')
    if units is None:
        units = subprocess.check_output(['systemctl', 'list-units', '--all', '--no-legend',
                                         '--plain', 'ocdev-job-*']).decode()
    # Inactive/failed units are allowed; transitions and active units fail closed.
    for line in units.splitlines():
        fields = line.split()
        if len(fields) < 4 or fields[2] not in ('inactive', 'failed'):
            raise ValueError('ocdev jobs not idle')


def layout(files, root=Path('/')):
    mapping = {
        'ocdev-writer': Path('/srv/ops/bin/opencode-writer/ocdev-writer'),
        'sandbox/run-job.sh': Path('/home/ocdev/bin/run-job.sh'),
        'sandbox/writer-supervisor.py': Path('/home/ocdev/bin/writer-supervisor.py'),
        'sandbox/ocdev-run-job': Path('/usr/local/bin/ocdev-run-job'),
        'sandbox/ocdev-pull-patch': Path('/usr/local/bin/ocdev-pull-patch'),
        'sandbox/ocdev-sandbox.sh': Path('/usr/local/lib/ocdev-sandbox.sh'),
    }
    for name in files:
        if name.startswith('p3/') and name.endswith(('.py', '.sh')):
            mapping[name] = Path('/srv/ops/bin/opencode-writer') / name
    required = {'p3/cli.py', 'p3/adapters.py', 'p3/process.py', 'p3/profiles.py',
                'p3/root-probe.sh', 'p3/installer.py', 'p3/write_policy.py', 'provision-ripgrep.py',
                'p3/job-tmp.sh'}
    if not required.issubset(files) or not set(mapping).issubset(files):
        raise ValueError('missing required tracked source')
    mapping['provision-ripgrep.py'] = Path('/srv/ops/bin/opencode-writer/provision-ripgrep.py')
    return {name: root / target.relative_to('/') for name, target in mapping.items()}


def sibling_layout(files, root=Path('/')):
    """Same-source extra installs. Each item is (source_name, target_path)."""
    extras = []
    if 'p3/write_policy.py' in files:
        extras.append(('p3/write_policy.py', root / 'home/ocdev/bin/write_policy.py'))
    if 'p3/job-tmp.sh' in files:
        extras.append(('p3/job-tmp.sh', root / 'home/ocdev/bin/job-tmp.sh'))
    return extras


def recovery(home, clone, backup, transaction, account):
    """Associate unknown dirty work only after a full verified archive; never reset."""
    state = home / '.job-state'
    previous = ''
    if state.exists() or state.is_symlink():
        st = state.lstat()
        if (not stat.S_ISREG(st.st_mode) or st.st_uid != account.pw_uid or
                stat.S_IMODE(st.st_mode) != 0o600):
            raise ValueError('unsafe recovery state')
        previous = state.read_text().strip()
    dirty = git(clone, 'status', '--porcelain=v1', '--untracked-files=all', '--ignored').strip()
    if not dirty:
        return
    if previous and not previous.startswith('handoff:'):
        if not re.fullmatch('[A-Za-z0-9_-]{1,80}', previous):
            raise ValueError('invalid owner state')
        return  # Existing job still owns its work. P1 preserves it before next setup.
    if previous.startswith('handoff:'):
        old = previous.removeprefix('handoff:')
        if old:
            if not re.fullmatch('[A-Za-z0-9_-]{1,80}', old):
                raise ValueError('invalid handoff state')
            # Keep authoritative old patch intact, also record a verified independent copy.
            old_patch = home / 'out' / old / 'latest.patch'
            if not old_patch.is_file() or old_patch.is_symlink():
                raise ValueError('handoff patch unavailable')
            transaction.save(old_patch)
    archive = backup / 'clone.tar'
    with tarfile.open(archive, 'x') as stream:
        stream.add(clone, arcname=clone.name)
    archive.chmod(0o600)
    archive_hash = file_digest(archive)
    listing = []
    with tarfile.open(archive) as stream:
        for member in stream:
            listing.append(member.name)
            if member.isfile():
                source = clone.parent / member.name
                with stream.extractfile(member) as content:
                    if stream_digest(content) != file_digest(source):
                        raise ValueError('clone archive content mismatch')
    if not any(n.startswith(clone.name + '/.git/') for n in listing):
        raise ValueError('archive missing .git')
    (backup / 'clone.tar.list').write_text('\n'.join(listing) + '\n')
    if file_digest(archive) != archive_hash:
        raise ValueError('clone archive hash mismatch')
    (backup / 'clone.tar.sha256').write_text(archive_hash + '\n')
    job = 'recovery-' + backup.name
    out = home / 'out' / job
    out.mkdir(mode=0o750)
    os.chown(out, account.pw_uid, account.pw_gid)
    entry = transaction.save(state)
    # State is under ocdev home: use its existing P1 safe atomic contract, not root install roots.
    fd, temporary = tempfile.mkstemp(prefix='.job-state-', dir=home)
    with os.fdopen(fd, 'wb') as stream:
        stream.write((job + '\n').encode())
        stream.flush()
        os.fchmod(stream.fileno(), 0o600)
        os.fchown(stream.fileno(), account.pw_uid, account.pw_gid)
        os.fsync(stream.fileno())
    os.replace(temporary, state)
    (backup / 'recovery.json').write_text(json.dumps({'job': job, 'previous': previous,
                                                    'state_backup': entry, 'archive': archive_hash}))


def ensure_root_dir(path):
    if not path.exists():
        ensure_root_dir(path.parent)
        safe_path(path)
        path.mkdir(mode=0o755)
        os.chown(path, 0, 0)
    safe_path(path, target=False)


def validate_runner_directory(path, expected_uid, expected_gid, *, fd=None):
    """Accept the established account-owned bin without changing its metadata."""
    if fd is None:
        opened = open_parent(path / '.runner-check')
        try:
            return validate_runner_directory(path, expected_uid, expected_gid, fd=opened)
        finally:
            os.close(opened)
    st = os.fstat(fd)
    if not stat.S_ISDIR(st.st_mode) or st.st_uid not in (0, expected_uid) or st.st_mode & 0o022:
        raise ValueError('unsafe runner directory owner or mode')
    access = (st.st_mode >> (6 if st.st_uid == expected_uid else
                            3 if st.st_gid == expected_gid else 0)) & 0o7
    if access & 0o5 != 0o5:
        raise ValueError('runner directory must be readable and searchable by account')
    check_parent_identity(path, fd)


def check_parent_identity(path, fd):
    # Walk again without following any ancestor links; never use this path for writes.
    current = open_parent(path / '.identity-check')
    try:
        pinned, actual = os.fstat(fd), os.fstat(current)
        if (pinned.st_dev, pinned.st_ino) != (actual.st_dev, actual.st_ino):
            raise ValueError('publication parent moved; preserve backup and staging')
    finally:
        os.close(current)


@contextmanager
def pinned_runner_directory(path, account, validate):
    fd = open_parent(path / '.runner-pin')
    try:
        validate(path, account.pw_uid, account.pw_gid, fd=fd)
        yield fd
    finally:
        os.close(fd)


def install(expected, *, source=SOURCE, root=Path('/'), guard_fn=guard,
            ensure_dir=ensure_root_dir, validate=safe_path, publish=atomic,
            provision_fn=None, account=None, runner_dir_check=validate_runner_directory):
    # Dependency injection is an internal fixture API, deliberately absent from the root CLI.
    files = verify_source(source, expected)
    guard_fn()  # Called while the shell owns both locks.
    mapping = layout(files, root)
    siblings = sibling_layout(files, root)
    home = root / 'home/ocdev'
    account = account or pwd.getpwnam('ocdev')
    with pinned_runner_directory(home / 'bin', account, runner_dir_check) as runner_fd:
        stamp = datetime.datetime.now(ZoneInfo('Asia/Jerusalem'))
        backup_parent = root / 'srv/ops/backups/opencode-writer'
        ensure_dir(backup_parent)
        backup = backup_parent / (stamp.strftime('%Y%m%dT%H%M%S') + '-' + os.urandom(4).hex())
        tx = Transaction(backup, validate=validate, publish=publish)
        print('backup=' + str(backup), flush=True)
        changelog = root / 'srv/ops/CHANGELOG.md'
        # All backups (including CHANGELOG and rg) must finish before the first replacement.
        targets = list(mapping.values()) + [target for _, target in siblings] + [changelog, home / '.cache/opencode/bin/rg', home / '.job-state']
        # Ocdev-owned paths use no-follow ancestor checks without root ownership requirement.
        def artifact_validate(path):
            for parent in path.parents:
                if parent.is_symlink() or not parent.is_dir():
                    raise ValueError('unsafe artifact ancestor')
            if path.is_symlink() or path.exists() and not path.is_file():
                raise ValueError('unsafe artifact target')
        entries = {}
        sibling_targets = {target for _, target in siblings}
        for target in targets:
            if target in mapping.values() or target in sibling_targets or target == changelog:
                # Runtime bin is pinned for the whole transaction, including backup reads.
                if target.is_relative_to(home / 'bin'):
                    artifact_validate(target)
                    runner_dir_check(target.parent, account.pw_uid, account.pw_gid, fd=runner_fd)
                else:
                    ensure_dir(target.parent)
            saved_validate = tx.validate
            if target.is_relative_to(home):
                tx.validate = artifact_validate
            entries[target] = tx.save(target)
            if target.is_relative_to(home / 'bin'):
                check_parent_identity(target.parent, runner_fd)
            tx.validate = saved_validate
        (backup / 'source-manifest.json').write_text(json.dumps(
            {name: digest(files[name]) for name in mapping}, indent=2) + '\n')
        rg_entry = entries[home / '.cache/opencode/bin/rg']
        if not rg_entry['absent'] and (rg_entry['mode'], rg_entry['uid'], rg_entry['gid']) != (
                0o755, account.pw_uid, account.pw_gid):
            raise ValueError('existing rg metadata differs from P2 contract; preserve and investigate')
        # Reuse the real P2 API and its pinned archive/member digests; no duplicate extraction.
        if provision_fn is None:
            spec = importlib.util.spec_from_file_location('kod_p2_provisioner', source / 'provision-ripgrep.py')
            module = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = module
            spec.loader.exec_module(module)
            provision_fn = module.provision
        provision_fn(backup_dir=backup)
        # Recovery saves metadata through the transaction; ocdev artifacts have a separate validator.
        tx.validate = artifact_validate
        recovery(home, home / 'work/the-digital-space', backup, tx, account)
        tx.validate = saved_validate
        guard_fn()
        for name, target in list(mapping.items()) + siblings:
            if target.is_relative_to(home / 'bin'):
                def publish_runner(path, data, mode, uid, gid):
                    runner_dir_check(path.parent, account.pw_uid, account.pw_gid, fd=runner_fd)
                    publish_bytes(path, data, mode, uid, gid, parent_fd=runner_fd)
                tx.publish = publish_runner
            else:
                tx.publish = publish
            tx.replace(entries[target], files[name], mode=0o755 if name.endswith('.sh') or
                       name in ('ocdev-writer', 'sandbox/ocdev-run-job', 'sandbox/ocdev-pull-patch') else 0o644)
        tx.publish = publish
        old = b'' if entries[changelog]['absent'] else (backup / entries[changelog]['backup']).read_bytes()
        text = (f"## {stamp.isoformat()} — root orchestrator\n"
                f"Installed reviewed portable writer after merge; capacity fallback and patch preservation.\n"
                f"Source: {expected}\nBackup: {backup}\n"
                f"Undo: follow source docs/rollback.md using {backup}/manifest.json; quarantine new files.\n\n")
        tx.replace(entries[changelog], text.encode() + old, mode=0o644)
        (backup / 'completed.json').write_text(json.dumps({'source': expected, 'completed': True}) + '\n')


def publish_bytes(path, data, mode, uid, gid, *, parent_fd=None):
    parent = open_parent(path) if parent_fd is None else os.dup(parent_fd)
    staging = '.installer-stage-' + os.urandom(16).hex()
    stage_fd = None
    try:
        check_parent_identity(path.parent, parent)
        # The account can rename entries in bin, but cannot access private staging.
        # Open and verify it before any file creation, chmod or chown.
        os.mkdir(staging, 0o700, dir_fd=parent)
        stage_fd = os.open(staging, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        st = os.fstat(stage_fd)
        if st.st_uid != os.geteuid() or stat.S_IMODE(st.st_mode) != 0o700:
            raise ValueError('unsafe private publication staging')
        fd = os.open('payload', os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                     0o600, dir_fd=stage_fd)
        with os.fdopen(fd, 'w+b') as stream:
            stream.write(data)
            stream.flush()
            os.fchown(stream.fileno(), uid, gid)
            os.fchmod(stream.fileno(), mode)
            os.fsync(stream.fileno())
            pinned = os.fstat(stream.fileno())
            current = os.stat('payload', dir_fd=stage_fd, follow_symlinks=False)
            stream.seek(0)
            if ((pinned.st_dev, pinned.st_ino) != (current.st_dev, current.st_ino) or
                    not stat.S_ISREG(current.st_mode) or current.st_nlink != 1 or
                    (stat.S_IMODE(current.st_mode), current.st_uid, current.st_gid) != (mode, uid, gid) or
                    stream_digest(stream) != digest(data)):
                raise ValueError('publication staging tampered; preserve backup and staging')
            try:
                target = os.stat(path.name, dir_fd=parent, follow_symlinks=False)
                if not stat.S_ISREG(target.st_mode) or target.st_nlink != 1:
                    raise ValueError('unsafe publication target')
            except FileNotFoundError:
                pass
            check_parent_identity(path.parent, parent)
            os.replace('payload', path.name, src_dir_fd=stage_fd, dst_dir_fd=parent)
        os.fsync(parent)
        check_parent_identity(path.parent, parent)
        # Empty private staging only; failures retain all staging for investigation.
        os.rmdir(staging, dir_fd=parent)
    finally:
        if stage_fd is not None:
            os.close(stage_fd)
        os.close(parent)


if __name__ == '__main__':
    try:
        if os.geteuid() != 0 or len(sys.argv) not in (3, 5) or sys.argv[1] not in ('verify', 'install'):
            raise ValueError('root worker invoked through install.sh only')
        if sys.argv[1] == 'verify':
            verify_source(SOURCE, sys.argv[2])
        else:
            if len(sys.argv) != 5:
                raise ValueError('inherited packaging and clone lock FDs required')
            for fd_text, path in zip(sys.argv[3:], ('/run/lock/vps-backup-packaging.lock',
                                                  '/home/ocdev/.job.lock')):
                fd = int(fd_text)
                actual, expected_stat = os.fstat(fd), os.stat(path, follow_symlinks=False)
                if (actual.st_dev, actual.st_ino) != (expected_stat.st_dev, expected_stat.st_ino):
                    raise ValueError('lock inode mismatch')
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            install(sys.argv[2])
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        sys.exit(f'installer failed; preserve backup and follow docs/rollback.md: {exc}')
