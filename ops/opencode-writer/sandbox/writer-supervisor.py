#!/usr/bin/env python3
"""Single owner of the clone lock, child groups, deadlines and publications.

Linux only (the sandbox is Linux). No background checkpoint workers. Children
close the lock FD. The supervisor retains it until every owned group is quiet.
"""
import ctypes
import datetime
import fcntl
import os
from pathlib import Path
import re
import signal
import stat
import subprocess
import sys
import tempfile
import time

_HERE = Path(__file__).resolve().parent
for _candidate in (_HERE, _HERE.parent / 'p3'):
    if str(_candidate) not in sys.path:
        sys.path.insert(0, str(_candidate))
from write_policy import HANDOFF_PATHSPECS, filter_status_bytes

HOME = Path('/home/ocdev')
WRITER_CAP_SECONDS = 900  # Fixed policy, never read from the environment.
CHECKPOINT_SECONDS = 30
STOP_BUDGET_SECONDS = 12
SNAPSHOT_SECONDS = 20
SETUP_SECONDS = 180
ATTEMPTS = 3


class Failure(Exception):
    pass


def stamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def safe_regular(path, private=False):
    st = path.lstat()
    if not stat.S_ISREG(st.st_mode) or st.st_uid != os.geteuid():
        raise Failure(f'unsafe regular file: {path}')
    if private and stat.S_IMODE(st.st_mode) & 0o077:
        raise Failure(f'unsafe permissions: {path}')


def safe_directory(path):
    st = path.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.geteuid():
        raise Failure(f'unsafe directory: {path}')


def publish(source, target):
    """Same-directory exact-target rename; never follow an artifact symlink."""
    safe_directory(target.parent)
    safe_regular(source)
    try:
        safe_regular(target)
    except FileNotFoundError:
        pass
    # Unlike mv, replace cannot silently move source *into* a directory.
    with source.open('rb') as handle:
        os.fsync(handle.fileno())
    os.replace(source, target)


def group_members(pgid):
    members = []
    for path in Path('/proc').glob('[0-9]*/stat'):
        try:
            fields = path.read_text().rsplit(') ', 1)[1].split()
            if int(fields[2]) == pgid:
                members.append((int(path.parent.name), fields[0]))
        except (OSError, ValueError, IndexError):
            continue
    return members


class Supervisor:
    def __init__(self):
        self.repo = HOME / 'work/the-digital-space'
        self.out = None
        self.writer = None
        self.groups = {}
        self.stop_signal = None
        self.stop_deadline = None
        self.writer_deadline = None
        self.ready = False
        self.patch_failed = False
        self.last_excluded_handoff = []
        # Adopt orphaned grandchildren so killed helper/writer groups are reaped.
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.prctl(36, 1, 0, 0, 0) != 0:  # PR_SET_CHILD_SUBREAPER
            raise Failure('cannot establish child ownership')
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, self.request_stop)

    def log(self, message):
        print(f'{stamp()} {message}', file=sys.stderr, flush=True)

    def request_stop(self, sig, _frame):
        if self.stop_signal is None:
            self.stop_signal = sig
            self.stop_deadline = time.monotonic() + STOP_BUDGET_SECONDS

    def deadline(self, seconds):
        end = time.monotonic() + seconds
        if self.stop_deadline is not None:
            end = min(end, self.stop_deadline)
        return end

    def remaining(self, end):
        if self.stop_deadline is not None:
            end = min(end, self.stop_deadline)
        return end - time.monotonic()

    def spawn(self, args, **kwargs):
        writer_group = {self.writer.pid} if self.writer else set()
        if set(self.groups) - writer_group:
            raise Failure('previous helper group not reaped; refusing further work')
        child = subprocess.Popen(args, start_new_session=True, close_fds=True,
                                 cwd=self.repo, **kwargs)
        self.groups[child.pid] = child
        return child

    @staticmethod
    def send_group(pgid, sig):
        try:
            os.killpg(pgid, sig)
        except ProcessLookupError:
            pass

    def quiesce(self, child, end, grace=0):
        """Leader exit does not imply group exit. Always kill/reap the group."""
        pgid = child.pid
        self.send_group(pgid, signal.SIGTERM)
        until = min(time.monotonic() + grace, end - 0.3)
        while time.monotonic() < until:
            child.poll()
            if not any(s not in ('Z', 'X') for _, s in group_members(pgid)):
                break
            time.sleep(0.01)
        self.send_group(pgid, signal.SIGKILL)
        # Reap direct child first, then adopted group descendants. No publication
        # or unlock is allowed while any process in the group can still write.
        while not self.reap_group(child):
            if time.monotonic() >= end:
                raise Failure(f'group {pgid} did not quiesce before deadline')
            time.sleep(0.005)

    def reap_group(self, child):
        child.poll()
        try:
            while os.waitpid(-child.pid, os.WNOHANG)[0]:
                pass
        except ChildProcessError:
            pass
        if group_members(child.pid):
            return False
        self.groups.pop(child.pid, None)
        return True

    def command(self, args, end, env=None, output=None, interruptible=False):
        if self.remaining(end) < 0.15:
            raise Failure('command deadline exhausted')
        initial_signal = self.stop_signal
        with tempfile.TemporaryFile() as captured:
            child = self.spawn(args, env=env, stdout=output or captured)
            failed = False
            try:
                while child.poll() is None:
                    if (self.remaining(end) < 0.15 or
                        (interruptible and self.stop_signal != initial_signal)):
                        failed = True
                        break
                    time.sleep(0.01)
                self.quiesce(child, min(end, self.stop_deadline or end))
                if failed or child.returncode != 0:
                    raise Failure(f'command failed ({child.returncode}): {args[0:2]}')
                captured.seek(0)
                return captured.read()
            finally:
                if child.pid in self.groups:
                    self.send_group(child.pid, signal.SIGKILL)

    def git(self, *args, end, **kwargs):
        return self.command(['git', *args], end, **kwargs)

    def inspect(self, end, interruptible=False):
        # Errors are exceptions, never an empty/clean status.
        # Ownership checks consume the full status, never presentation filtering.
        raw = self.git('status', '--porcelain', '--untracked-files=all',
                       end=end, interruptible=interruptible)
        _, self.last_excluded_handoff = filter_status_bytes(raw)
        return raw

    def snapshot(self, target, end, interruptible=False):
        safe_directory(target.parent)
        for attempt in range(ATTEMPTS):
            fd, name = tempfile.mkstemp(prefix='.snapshot-', dir=target.parent)
            os.close(fd)
            temporary = Path(name)
            index = Path(name + '.index')
            try:
                env = dict(os.environ, GIT_INDEX_FILE=str(index))
                for args in (('read-tree', 'HEAD'), ('add', '-A', *HANDOFF_PATHSPECS)):
                    self.git(*args, end=end, env=env, interruptible=interruptible)
                with temporary.open('wb') as output:
                    self.git('diff', '--cached', '--binary', 'HEAD', *HANDOFF_PATHSPECS, end=end,
                             env=env, output=output, interruptible=interruptible)
                if self.remaining(end) < 0.1:
                    raise Failure('publication deadline exhausted')
                size = temporary.stat().st_size
                publish(temporary, target)
                self.log(f'snapshot ok dest={target} attempt={attempt + 1} bytes={size}')
                return
            except (Failure, OSError) as exc:
                self.log(f'snapshot failed: {exc}')
                if self.remaining(end) < 0.2 or (interruptible and self.stop_signal):
                    break
            finally:
                for path in (temporary, index, Path(str(index) + '.lock')):
                    path.unlink(missing_ok=True)
        raise Failure('snapshot failed; existing patch left intact')

    def read_state(self):
        path = HOME / '.job-state'
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except FileNotFoundError:
            return '', False
        with os.fdopen(fd) as handle:
            safe_regular(path, private=True)
            value = handle.read(128).strip()
        handoff = value.startswith('handoff:')
        previous = value.removeprefix('handoff:') if handoff else value
        if previous and not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', previous):
            raise Failure('unsafe job state')
        return previous, handoff

    def write_state(self, job):
        fd, name = tempfile.mkstemp(prefix='.job-state-', dir=HOME)
        temporary = Path(name)
        try:
            with os.fdopen(fd, 'w') as handle:
                handle.write(job + '\n')
            publish(temporary, HOME / '.job-state')
        finally:
            temporary.unlink(missing_ok=True)

    def run(self, args):
        if not 2 <= len(args) <= 4:
            raise Failure('usage: run-job.sh <prompt-file> <base-sha> [model] [job-id]')
        prompt, base = args[:2]
        model = args[2] if len(args) > 2 else 'opencode/nemotron-3.5-lightning-free'
        job = args[3] if len(args) > 3 else time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
        if not re.fullmatch(r'[a-fA-F0-9]{7,40}', base) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', job):
            raise Failure('invalid sha or job-id')
        if model != 'opencode/big-pickle' and not re.fullmatch(r'opencode/[A-Za-z0-9._-]+-free', model):
            raise Failure('only free Zen models allowed')
        if os.environ.get('OCDEV_SANDBOX') != '1':
            raise Failure('use ocdev-run-job resource-limited wrapper')
        def input_path(value):
            path = Path(value).resolve(strict=True)
            if not path.is_relative_to(HOME / 'in') or not path.is_file() or not os.access(path, os.R_OK):
                raise Failure('input must be a readable regular file under in/')
            return path
        prompt = input_path(prompt)
        seed = os.environ.get('OCDEV_WORKTREE_PATCH')
        if seed:
            seed = input_path(seed)
        # O_NOFOLLOW prevents a lock-path redirect. Keep this FD until finish.
        self.lock_fd = os.open(HOME / '.job.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            fcntl.flock(self.lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Failure('another job is running')
        previous, handoff = self.read_state()
        if previous == job:
            raise Failure('job state already names this job')
        safe_directory(HOME / 'out')
        if previous:
            safe_directory(HOME / 'out' / previous)
            if handoff:
                safe_regular(HOME / 'out' / previous / 'latest.patch', private=True)
        out = HOME / 'out' / job
        out.mkdir(mode=0o750)
        self.out = out
        log = os.open(self.out / 'job.log', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o640)
        os.dup2(log, 1)
        os.dup2(log, 2)
        os.close(log)
        self.status_path = self.out / 'status-after.txt'
        self.status_path.write_text(f'model={model}\nbase={base}\nstart={stamp()}\n')
        end = self.deadline(60)
        dirty = self.inspect(end)
        if (handoff or not previous) and dirty:
            raise Failure('dirty worktree without job ownership; refusing destructive reset (see recovery in README)')
        if previous and not handoff:
            # Always save, even a checked empty/reverted state.
            self.snapshot(HOME / 'out' / previous / 'latest.patch', end)
            self.log(f'preserved_previous={previous}')
        if self.stop_signal:
            raise Failure('stop requested before reset')
        end = self.deadline(SETUP_SECONDS)
        for command in (
            ('remote', 'set-url', 'origin', 'https://github.com/aharonyaircohen/the-digital-space.git'),
            ('remote', 'set-url', '--push', 'origin', 'DISABLED-no-push-from-vps'),
            ('config', 'core.hooksPath', str(HOME / '.config/git/hooks')),
            ('config', 'credential.helper', ''), ('fetch', '--no-tags', 'origin')):
            self.git(*command, end=end, interruptible=True)
        resolved = self.git('rev-parse', '--verify', base + '^{commit}', end=end).decode().strip()
        if self.stop_signal:
            raise Failure('stop requested before reset')
        # Persist release of worktree ownership before any destructive command.
        # A retry must use the saved artifact, never snapshot setup's clean tree
        # over it. Failed publication leaves the still-owned worktree untouched.
        self.write_state('handoff:' + previous)
        # Refuse a reset that could overwrite guarded tracked content. Untracked
        # protocol files survive clean at every depth; checkout itself refuses
        # an untracked collision. Keep the existing ownership/snapshot gates.
        tracked = self.git('diff-index', '--name-only', 'HEAD', '--',
                           '**/WRITER-RESULT.json', 'WRITER-RESULT.json',
                           '**/WRITER-REQUEST.json', 'WRITER-REQUEST.json', end=end)
        if tracked.strip():
            raise Failure('guarded tracked handoff changes; refusing reset')
        # Dedicated disposable clone only. All previous edits were saved above.
        for command in (('reset', '--hard'),
                        ('clean', '-fdx', '-e', 'WRITER-RESULT.json', '-e', 'WRITER-REQUEST.json'),
                        ('checkout', '--detach', resolved)):
            if self.stop_signal:
                raise Failure('stop requested during setup')
            self.git(*command, end=end, interruptible=True)
        if self.stop_signal:
            raise Failure('stop requested during setup')
        self.write_state(job)
        self.ready = True
        if seed:
            self.git('apply', '--check', '--', str(seed), end=end)
            self.git('apply', '--', str(seed), end=end)
        self.log(f'writer_cap={WRITER_CAP_SECONDS} checkpoint_seconds={CHECKPOINT_SECONDS}')
        self.writer = self.spawn(['nice', '-n', '10', 'opencode', '--standalone', 'run',
                                  '--auto', '--agent', 'build', '-m', model,
                                  '--title', 'vps-zen-job', prompt.read_text()])
        self.writer_deadline = time.monotonic() + WRITER_CAP_SECONDS
        self.log(f'writer_pgid={self.writer.pid}')
        # Persist handle for fixture cleanup after deliberately killing supervisor.
        (self.out / 'writer.pgid').write_text(str(self.writer.pid) + '\n')
        checkpoint = time.monotonic() + CHECKPOINT_SECONDS
        timed_out = False
        while self.writer.poll() is None and not self.stop_signal:
            if time.monotonic() >= self.writer_deadline:
                self.send_group(self.writer.pid, signal.SIGKILL)
                timed_out = True
                break
            if time.monotonic() >= checkpoint:
                try:
                    end = min(self.deadline(SNAPSHOT_SECONDS), self.writer_deadline)
                    self.inspect(end, interruptible=True)
                    self.snapshot(self.out / 'latest.patch', end, interruptible=True)
                except (Failure, OSError) as exc:
                    self.log(f'checkpoint failed: {exc}')
                checkpoint = time.monotonic() + CHECKPOINT_SECONDS
            time.sleep(0.01)
        rc = self.writer.poll() or 0
        return 124 if timed_out else (128 - rc if rc < 0 else rc)

    def finish(self, rc):
        if self.stop_signal:
            self.log(f'stop={signal.Signals(self.stop_signal).name.removeprefix("SIG")}')
        end = self.deadline(STOP_BUDGET_SECONDS)
        # Freeze the absolute deadline for the entire shutdown, not each call.
        self.stop_deadline = end
        try:
            if self.writer:
                # Never extend writer lifetime past the fixed cap for TERM grace.
                grace = min(1.0, max(0, (self.writer_deadline or end) - time.monotonic()))
                self.quiesce(self.writer, end, grace=grace)
            if self.ready:
                if self.groups:
                    raise Failure('helper group not reaped; refusing final publication')
                status = self.inspect(end)
                self.snapshot(self.out / 'latest.patch', end)
            else:
                status = b''
        except (Failure, OSError) as exc:
            self.log(str(exc))
            self.patch_failed = True
            rc = rc or 70
            status = b''
        if self.stop_signal:
            rc = 128 + self.stop_signal
        if self.out:
            with (self.out / 'status-after.txt').open('ab') as handle:
                handle.write(f'exit={rc}\nend={stamp()}\npatch_status={"failed" if self.patch_failed else "ok"}\n'.encode())
                handle.write(filter_status_bytes(status)[0])
            try:
                excluded = getattr(self, 'last_excluded_handoff', [])
                if excluded:
                    (self.out / 'excluded-handoff.json').write_text(
                        __import__('json').dumps({'excludedHandoffFiles': excluded}, indent=2) + '\n')
            except Exception:
                pass
        # Every registered group must be gone before return releases the lock.
        # If an uninterruptible kernel task defies KILL, retain the lock and fail
        # closed; systemd's unchanged hard stop is the final external boundary.
        for pgid in self.groups:
            self.send_group(pgid, signal.SIGKILL)
        while self.groups:
            for child in list(self.groups.values()):
                self.reap_group(child)
            if self.groups:
                time.sleep(0.01)
        self.log(f'finalized rc={rc} patch_status={"failed" if self.patch_failed else "ok"}')
        return rc


def main():
    os.umask(0o027)
    os.environ['GIT_OPTIONAL_LOCKS'] = '0'
    supervisor = Supervisor()
    rc = 2
    try:
        rc = supervisor.run(sys.argv[1:])
    except (Failure, OSError, ValueError) as exc:
        supervisor.log(str(exc))
        supervisor.patch_failed = True
    return supervisor.finish(rc)


if __name__ == '__main__':
    sys.exit(main())
