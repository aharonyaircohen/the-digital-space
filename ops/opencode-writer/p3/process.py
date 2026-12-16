"""Bounded process groups. No caller-supplied environment can raise the deadlines."""
import os
import signal
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path

CHAIN_SECONDS = 900
PROBE_SECONDS = 25
TEARDOWN_SECONDS = 3


@dataclass
class Result:
    rc: int
    duration: float
    reason: str


def clean_env():
    home = str(Path.home())
    env = {'HOME': home, 'PATH': os.environ.get('PATH', '/usr/bin:/bin'),
           'USER': os.environ.get('USER', ''), 'LOGNAME': os.environ.get('USER', ''),
           'NO_COLOR': '1', 'GIT_OPTIONAL_LOCKS': '0'}
    if 'TMPDIR' in os.environ:
        env['TMPDIR'] = os.environ['TMPDIR']
    return env


def group_alive(pgid):
    proc_root = Path('/proc')
    if proc_root.is_dir():
        for entry in proc_root.iterdir():
            if not entry.name.isdigit():
                continue
            try:
                fields = (entry / 'stat').read_text().rsplit(')', 1)[1].split()
                if int(fields[2]) == pgid and fields[0] != 'Z':
                    return True
            except (OSError, ValueError, IndexError):
                continue
        return False
    try:
        os.killpg(pgid, 0)
        return True
    except ProcessLookupError:
        return False


def run(command, out, err, seconds, *, cwd=None, env=None, on_stop=None, teardown_seconds=TEARDOWN_SECONDS):
    """Stop the group even after leader exit; stream exact bytes to private artifacts.

    on_stop is for a root adapter's owned unit and runs before launcher teardown.
    SIGKILL, escaped sessions and uninterruptible kernel tasks remain external limits.
    """
    started = time.monotonic()
    caught = []
    previous = {}
    def interrupted(signum, _frame):
        caught.append(signum)
    for sig in (signal.SIGINT, signal.SIGTERM):
        previous[sig] = signal.signal(sig, interrupted)
    proc = None
    reason = 'exit'
    teardown_started = None
    callback_error = None
    teardown_seconds = min(teardown_seconds, TEARDOWN_SECONDS)
    try:
        with open(out, 'wb') as stdout, open(err, 'wb') as stderr:
            try:
                proc = subprocess.Popen(command, stdout=stdout, stderr=stderr,
                                        cwd=cwd, env=env or clean_env(), start_new_session=True)
            except OSError as exc:
                stderr.write(str(exc).encode())
                return Result(127, time.monotonic() - started, 'spawn-error')
            while proc.poll() is None:
                if caught or time.monotonic() - started >= seconds:
                    reason = 'signal' if caught else 'timeout'
                    teardown_started = time.monotonic()
                    if on_stop:
                        try:
                            on_stop()
                        except BaseException as exc:
                            # Reap our local group before propagating adapter failure.
                            callback_error = exc
                    break
                time.sleep(.02)
            # Parent still owns pgid even when the leader exited. Never use kill(0).
            teardown_deadline = (teardown_started or time.monotonic()) + teardown_seconds
            for sig, grace in ((signal.SIGTERM, .2), (signal.SIGKILL, teardown_seconds)):
                try:
                    os.killpg(proc.pid, sig)
                except ProcessLookupError:
                    break
                until = min(time.monotonic() + grace, teardown_deadline)
                while time.monotonic() < until:
                    proc.poll()
                    if not group_alive(proc.pid):
                        break
                    time.sleep(.02)
                else:
                    continue
                break
            try:
                rc = proc.wait(timeout=.1)
            except subprocess.TimeoutExpired:
                rc, reason = 125, 'teardown-failed'
            if group_alive(proc.pid):
                rc, reason = 125, 'teardown-failed'
            if reason == 'timeout':
                rc = 124
            elif reason == 'signal':
                rc = 128 + caught[0]
            if callback_error is not None:
                raise callback_error
            return Result(rc, time.monotonic() - started, reason)
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
