"""Bounded writer handoff protocol shared by the CLI and VPS notifier.

No model, SSH or notification calls. Only verify() contacts the configured Git
origin, fetching into unique private refs; it never checks out returned code.
"""
import datetime as dt
import fcntl
import json
import math
import os
import re
import stat
import subprocess
import time
import uuid
from pathlib import Path

from installer import open_parent

JOB_ROOT = Path('/root')
MAX_BYTES = 64 * 1024
REQUEST = 'WRITER-REQUEST.json'
RESULT = 'WRITER-RESULT.json'
SHA = r'[0-9a-f]{40}'
CODE = r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}'
MODEL = r'[A-Za-z0-9][A-Za-z0-9_./:-]{0,127}'


def require(condition):
    if not condition:
        raise ValueError('invalid handoff data')


def fields(value, required, optional=()):
    require(isinstance(value, dict) and set(required) <= value.keys()
            and value.keys() <= set(required) | set(optional))


def token(value, pattern):
    require(isinstance(value, str) and re.fullmatch(pattern, value) is not None)
    return value


def utc(value):
    token(value, r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z')
    return dt.datetime.fromisoformat(value.replace('Z', '+00:00'))


def timestamp(value):
    return value.astimezone(dt.timezone.utc).isoformat().replace('+00:00', 'Z')


def branch(value):
    token(value, r'kody/[A-Za-z0-9_./-]{1,180}')
    require('..' not in value and '@{' not in value and '//' not in value)
    require(all(p and not p.startswith('.') and not p.endswith(('.', '.lock'))
                for p in value.split('/')))
    return value


def relative_path(value):
    require(isinstance(value, str) and 0 < len(value) <= 512)
    require(not value.startswith('/') and '\\' not in value)
    require(all(ord(c) >= 32 and ord(c) != 127 for c in value))
    require(all(p not in ('', '.', '..', '.git') for p in value.rstrip('/').split('/')))
    return value


def job_directory(job_dir, job):
    token(job, r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}')
    path = Path(job_dir).absolute()
    require(path == JOB_ROOT / ('kod-' + job))
    # Pin every ancestor without following symlinks, including the job directory.
    fd = open_parent(path / '.handoff-check')
    os.close(fd)
    return path


def read_bytes(path, limit=MAX_BYTES):
    path = Path(path).absolute()
    parent = open_parent(path)
    try:
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    finally:
        os.close(parent)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(stream.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_size <= limit)
        raw = stream.read(limit + 1)
    require(len(raw) <= limit)
    return raw


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result)
        result[key] = value
    return result


def decode(raw):
    require(len(raw) <= MAX_BYTES)
    return json.loads(raw, object_pairs_hook=unique_object)


def request(value, job_dir, *, check_prompt=True):
    fields(value, ('schemaVersion', 'job', 'branch', 'baseSha', 'promptFile',
                   'allowedPaths', 'deadline', 'createdAt', 'attempts'))
    require(type(value['schemaVersion']) is int and value['schemaVersion'] == 1)
    path = job_directory(job_dir, value['job'])
    branch(value['branch'])
    token(value['baseSha'], SHA)
    prompt = value['promptFile']
    require(isinstance(prompt, str) and len(prompt) <= 1024 and '\\' not in prompt)
    prompt = Path(prompt)
    require(prompt.is_absolute() and prompt.is_relative_to(path)
            and '..' not in prompt.parts and prompt != path)
    if check_prompt:
        read_bytes(prompt, 120 * 1024)
    allowed = value['allowedPaths']
    require(isinstance(allowed, list) and 0 < len(allowed) <= 128)
    for item in allowed:
        relative_path(item)
    require(utc(value['createdAt']) < utc(value['deadline']))
    attempts = value['attempts']
    require(isinstance(attempts, list) and 0 < len(attempts) <= 32)
    for attempt in attempts:
        fields(attempt, ('profile', 'model', 'failure'))
        require(attempt['profile'] == 'ocdev')
        token(attempt['model'], MODEL)
        require(attempt['model'].startswith('opencode/'))
        token(attempt['failure'], CODE)
    return value


def result(value, expected):
    fields(value, ('schemaVersion', 'job', 'status', 'branch', 'finishedAt'),
           ('headSha', 'reason', 'writer', 'patchBytes'))
    require(type(value['schemaVersion']) is int and value['schemaVersion'] == 1)
    token(value['job'], r'[A-Za-z0-9][A-Za-z0-9_-]{0,79}')
    branch(value['branch'])
    require(value['job'] == expected['job'] and value['branch'] == expected['branch'])
    require(value['status'] in ('ok', 'failed'))
    if value['status'] == 'ok':
        require('headSha' in value)
    else:
        require('reason' in value)
    if 'headSha' in value:
        token(value['headSha'], SHA)
    if 'reason' in value:
        # Short codes deliberately avoid raw stderr, prompts and credential text.
        token(value['reason'], CODE)
    finished = utc(value['finishedAt'])
    require(utc(expected['createdAt']) <= finished <= utc(expected['deadline']))
    if 'patchBytes' in value:
        require(type(value['patchBytes']) is int and 0 <= value['patchBytes'] <= 100 * 1024 * 1024)
    if 'writer' in value:
        writer = value['writer']
        fields(writer, ('environment', 'profile', 'model'))
        require(writer['environment'] in ('box', 'mac'))
        token(writer['profile'], CODE)
        token(writer['model'], MODEL)
    return value


def load_request(job_dir):
    return request(decode(read_bytes(Path(job_dir) / REQUEST)), job_dir)


def write_request(job_dir, value, *, new_round=False):
    request(value, job_dir)
    raw = (json.dumps(value, indent=2) + '\n').encode()
    require(len(raw) <= MAX_BYTES)
    path = Path(job_dir).absolute()
    parent = open_parent(path / REQUEST)
    try:
        lock = os.open('.writer-handoff.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW
                       | os.O_NONBLOCK, 0o600, dir_fd=parent)
        try:
            require(stat.S_ISREG(os.fstat(lock).st_mode))
            fcntl.flock(lock, fcntl.LOCK_EX)
            try:
                existing = os.stat(REQUEST, dir_fd=parent, follow_symlinks=False)
            except FileNotFoundError:
                existing = None
            require(existing is None or new_round and stat.S_ISREG(existing.st_mode))
            # Stage completely before disturbing the active request/result pair.
            staging = '.writer-request-stage-' + uuid.uuid4().hex
            fd = os.open(staging, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                         0o640, dir_fd=parent)
            with os.fdopen(fd, 'wb') as stream:
                os.fchmod(stream.fileno(), 0o640)
                stream.write(raw)
                stream.flush()
                os.fsync(stream.fileno())
            archive = result_archive = None
            published = False
            try:
                # Preserve the old request independently before replacing it.
                if existing is not None:
                    old = read_bytes(path / REQUEST)
                    require(old != raw)
                    archive = '.writer-request-' + uuid.uuid4().hex + '.json'
                    archived = os.open(archive, os.O_WRONLY | os.O_CREAT | os.O_EXCL,
                                       0o640, dir_fd=parent)
                    with os.fdopen(archived, 'wb') as stream:
                        stream.write(old)
                        stream.flush()
                        os.fsync(stream.fileno())
                try:
                    os.stat(RESULT, dir_fd=parent, follow_symlinks=False)
                except FileNotFoundError:
                    pass
                else:
                    require(new_round)
                    candidate = '.writer-result-' + uuid.uuid4().hex + '.json'
                    os.rename(RESULT, candidate, src_dir_fd=parent, dst_dir_fd=parent)
                    result_archive = candidate
                os.replace(staging, REQUEST, src_dir_fd=parent, dst_dir_fd=parent)
                published = True
                os.fsync(parent)
            except BaseException:
                # An unsuccessful round must leave the previous pair usable.
                # Retain failed publications, rather than deleting audit evidence.
                if published:
                    os.rename(REQUEST, '.writer-request-failed-' + uuid.uuid4().hex,
                              src_dir_fd=parent, dst_dir_fd=parent)
                    if archive:
                        os.rename(archive, REQUEST, src_dir_fd=parent, dst_dir_fd=parent)
                if result_archive:
                    os.rename(result_archive, RESULT, src_dir_fd=parent, dst_dir_fd=parent)
                raise
        finally:
            os.close(lock)
    finally:
        os.close(parent)


def wait(job_dir, timeout_seconds, *, poll_seconds=30, sleep=time.sleep):
    require(math.isfinite(timeout_seconds) and timeout_seconds >= 0)
    require(math.isfinite(poll_seconds) and poll_seconds > 0)
    try:
        expected = load_request(job_dir)
    except FileNotFoundError:
        # Only the absent request gets 11, never a request with a missing prompt.
        return 12 if os.path.lexists(Path(job_dir) / REQUEST) else 11
    except (OSError, ValueError, TypeError):
        return 12
    stop = time.monotonic() + min(timeout_seconds, max(0, (
        utc(expected['deadline']) - dt.datetime.now(dt.timezone.utc)).total_seconds()))
    while True:
        try:
            result(decode(read_bytes(Path(job_dir) / RESULT)), expected)
            return 0
        except FileNotFoundError:
            pass
        except (OSError, ValueError, TypeError):
            return 12
        remaining = min(stop - time.monotonic(), (utc(expected['deadline'])
                        - dt.datetime.now(dt.timezone.utc)).total_seconds())
        if remaining <= 0:
            return 10
        sleep(min(poll_seconds, remaining))


def git(repo, *args):
    try:
        return subprocess.check_output(['git', '-C', str(repo), *args],
                                       stderr=subprocess.DEVNULL, timeout=60)
    except (subprocess.SubprocessError, OSError):
        raise ValueError('handoff git verification failed') from None


def allowed_path(path, allowed):
    relative_path(path)
    return any(path == prefix.rstrip('/') or path.startswith(prefix.rstrip('/') + '/')
               for prefix in allowed)


def verify(job_dir, repo):
    expected = load_request(job_dir)
    returned = result(decode(read_bytes(Path(job_dir) / RESULT)), expected)
    require(returned['status'] == 'ok')
    namespace = 'refs/writer-handoff/' + uuid.uuid4().hex
    head, develop = namespace + '/head', namespace + '/develop'
    git(repo, 'fetch', '--no-tags', 'origin',
        'refs/heads/' + expected['branch'] + ':' + head,
        'refs/heads/develop:' + develop)
    require(git(repo, 'rev-parse', head).decode().strip() == returned['headSha'])
    require(git(repo, 'merge-base', head, develop).decode().strip() == expected['baseSha'])
    # Disable renames so both sides of moves must be allowed. Net diff is the
    # reviewable tree; each commit is also checked to catch reverted outside edits.
    comparisons = [(expected['baseSha'], head)]
    commits = git(repo, 'rev-list', expected['baseSha'] + '..' + head).splitlines()
    require(len(commits) <= 1000)
    for commit in commits:
        parents = git(repo, 'rev-list', '--parents', '-n', '1', commit.decode()).split()
        require(len(parents) == 2)  # handoff branches must be linear
        comparisons.append((parents[1].decode(), commit.decode()))
    for start, end in comparisons:
        paths = git(repo, 'diff', '--no-renames', '--name-only', '-z', start, end).split(b'\0')
        require(all(allowed_path(os.fsdecode(p), expected['allowedPaths']) for p in paths if p))
    return returned


def add_arguments(parser):
    parser.add_argument('--job-dir', type=Path)
    parser.add_argument('--branch')
    parser.add_argument('--base-sha')
    parser.add_argument('--prompt-file', type=Path)
    parser.add_argument('--allowed-path', action='append')
    parser.add_argument('--attempts-file', type=Path, help='bounded JSON list of ocdev failure codes')
    parser.add_argument('--deadline')
    parser.add_argument('--new-round', action='store_true')
    parser.add_argument('--timeout-seconds', type=float, default=2700)


def execute(args):
    require(args.job_dir is not None)
    if args.command == 'handoff-wait':
        return wait(args.job_dir, args.timeout_seconds)
    if args.command == 'handoff-verify':
        verify(args.job_dir, args.cwd)
        print('handoff-verified')
        return 0
    now = dt.datetime.now(dt.timezone.utc)
    require(args.prompt_file is not None and args.attempts_file is not None)
    value = dict(schemaVersion=1, job=args.job, branch=args.branch, baseSha=args.base_sha,
                 promptFile=str(args.prompt_file.absolute()), allowedPaths=args.allowed_path,
                 deadline=args.deadline or timestamp(now + dt.timedelta(minutes=45)),
                 createdAt=timestamp(now), attempts=decode(read_bytes(args.attempts_file)))
    write_request(args.job_dir, value, new_round=args.new_round)
    print('handoff-request-created')
    return 0
