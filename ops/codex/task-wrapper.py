#!/usr/bin/env python3
"""Small reusable stdlib helpers for task job wrappers (KOD-148).

This is a library with a thin CLI. Future wrappers should import/call these
functions (or invoke the subcommands) instead of copying ad-hoc snippets. It
never sends mail, pushes, installs, edits application code, or deletes a
pre-existing TMPDIR. All Git operations are explicit and bounded; all captured
text is masked before it reaches logs or evidence files.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import selectors
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

MAX_TEXT = 1024 * 1024          # bound on captured stdout/stderr per stream
MAX_LOG_BYTES = 8 * 1024 * 1024  # bound on a single inspect window
DEFAULT_TIMEOUT = 25.0
GIT_TIMEOUT = 60
RETRY_INTERVAL = 600.0          # seconds to wait before the next fresh attempt
WALL_BUDGET = 3 * 60 * 60.0     # three-hour wall budget
GRACE_SECONDS = 0.5             # grace for a leader's pipes to close on exit
TEARDOWN_SECONDS = 3.0          # bounded TERM then KILL for the whole group

PHASE_DONE = 'phase-done:'
# Legacy text parsing is diagnostic only; automatic retries use --json events.
ERROR_PREFIX = re.compile(
    r'^(?:\d{4}-\d\d-\d\d[T ][\d:.]+Z?\s+)?ERROR(?::|\s)')
FOOTER = re.compile(
    r'(?i)^(?:(?:total\s+)?tokens?\s+used\b.*|(?:total\s+)?token\s+usage\b.*|'
    r'usage\b.*|duration\b.*|elapsed\b.*|cost\b.*|\d[\d,]*)$')
CAPACITY = re.compile(
    r'at\s+capacity|rate[\s_-]*limit|\b429\b|\boverloaded\b|'
    r'free\s+usage\s+exceeded|\bquota\b', re.I)

TEST_DOMAINS = frozenset({
    'example.com', 'example.org', 'example.net', 'example.invalid',
    'test.invalid', 'localhost', 'invalid',
})
EMAIL = re.compile(
    r"(?<![\w.+-])([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64})@"
    r"([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+)")
BEARER = re.compile(r'\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}')
GH_TOKEN = re.compile(r'\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b')
SECRET_KV = re.compile(
    r"\b(api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|passwd|pwd)"
    r"(\s*[:=]\s*)([\"']?)([^\s\"',;]+)")
SECRET_FLAG = re.compile(r'token|secret|password|passwd|api[_-]?key|credential', re.I)
SECRET_ENV_KEY = re.compile(r'PASSWORD|TOKEN|SECRET|API_KEY|CREDENTIAL', re.I)
SHA = re.compile(r'[0-9a-f]{40}')
BRANCH = re.compile(r'[A-Za-z0-9][A-Za-z0-9._/-]*')


class WrapperError(Exception):
    """Refusal or bounded failure with an owner-safe (non-secret) message."""


# --------------------------------------------------------------------------
# Masking (shared, single source)

def is_test_domain(domain: str) -> bool:
    domain = domain.lower().rstrip('.')
    if domain in TEST_DOMAINS:
        return True
    labels = domain.split('.')
    # Mirror test-email-domains.txt wildcards: *.test and *.invalid, on labels.
    return len(labels) >= 2 and labels[-1] in ('test', 'invalid')


def _mask_email(match: re.Match[str]) -> str:
    local, domain = match.group(1), match.group(2)
    if (len(local) <= 5 and local.endswith('***')) or is_test_domain(domain):
        return match.group(0)
    head = local[:2] or 'x'
    return f'{head}***@{domain}'


def _env_spellings(env: dict[str, str]) -> list[str]:
    found = set()
    for key, value in env.items():
        if not isinstance(value, str) or len(value) < 4:
            continue
        if not SECRET_ENV_KEY.search(str(key)):
            continue
        found.add(value)
        found.add(json.dumps(value)[1:-1])  # JSON-escaped spelling
    return sorted(found, key=len, reverse=True)


def mask_text(text: str, env: dict[str, str] | None = None) -> str:
    """Mask non-test emails, bearer/GitHub tokens and secret values.

    Test-domain addresses (example.invalid, *.test, ...) stay readable so
    fixtures remain diagnosable; every other address becomes ``xx***@domain``.
    Values of PASSWORD/TOKEN/SECRET/API_KEY/CREDENTIAL env keys are masked in
    both raw and JSON-escaped spellings. ``env`` is the child's actual
    environment when passed by safe_run, otherwise the inherited environment.
    """
    if env is None:
        env = os.environ
    for spelling in _env_spellings(env):
        text = text.replace(spelling, '[REDACTED]')
    text = BEARER.sub(lambda m: m.group(1) + '[REDACTED]', text)
    text = GH_TOKEN.sub('[REDACTED]', text)
    text = SECRET_KV.sub(lambda m: f'{m.group(1)}{m.group(2)}{m.group(3)}'
                                   f'[REDACTED]{m.group(3)}', text)
    return EMAIL.sub(_mask_email, text)


def mask_command(command: list[str], env: dict[str, str] | None) -> list[str]:
    """Mask both inline and separate token/password flag values in metadata."""
    result: list[str] = []
    mask_next = False
    for arg in command:
        if mask_next:
            result.append('[REDACTED]')
            mask_next = False
            continue
        result.append(mask_text(arg, env))
        # `--token VALUE`: the value is a separate argv item, not an inline
        # `token=VALUE`, so mask the following item in JSON metadata too.
        if arg.startswith('-') and '=' not in arg and SECRET_FLAG.search(arg):
            mask_next = True
    return result


# --------------------------------------------------------------------------
# Literal validation

def validate_literal(text: str, expected: str, *, artifact: bool) -> bool:
    """Artifact literals fold BOTH sides with casefold; everything else exact.

    Git refs, SHAs, markers and model IDs must use ``artifact=False`` so a case
    change can never be silently accepted.
    """
    if not isinstance(text, str) or not isinstance(expected, str):
        raise WrapperError('literal inputs must be text')
    if not expected or len(expected) > 4096 or '\0' in expected:
        raise WrapperError('invalid expected literal')
    if artifact:
        return expected.casefold() in text.casefold()
    return expected in text


# --------------------------------------------------------------------------
# Phase and capacity helpers (operate on one invocation's log window)

def _terminal_line(text: str) -> str | None:
    """Last non-empty, non-footer line; not a quoted/echoed/indented line.

    Historical Codex logs end with an ERROR (sometimes twice) followed by a
    small token footer such as ``tokens used`` / ``44,296``. Those footers are
    skipped so the terminal ERROR is still recognized. Trailing blank lines are
    ignored; leading indentation is preserved so tool output cannot impersonate
    a terminal ERROR by coincidence.
    """
    lines = text.splitlines()
    while lines:
        line = lines[-1].rstrip()
        if not line.strip() or FOOTER.fullmatch(line.strip()):
            lines.pop()
            continue
        return line
    return None


def phase_is_done(text: str, phase: str) -> bool:
    """Read exact trimmed lines from STATUS, never from echoed model output."""
    return bool(phase) and any(line.strip() == PHASE_DONE + ' ' + phase
                               for line in text.splitlines())


def has_terminal_capacity(text: str, *, legacy: bool = False) -> bool:
    """Use top-level Codex --json control events, ignoring nested tool output.

    Legacy text parsing is available only for diagnosing archived logs. New
    wrappers always use structured events so an echoed ERROR cannot retry.
    """
    terminal = None
    for line in text.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if isinstance(event, dict) and event.get('type') in (
                'error', 'turn.failed', 'turn.completed'):
            terminal = event
    if terminal is not None:
        if terminal['type'] == 'turn.completed':
            return False
        error = terminal.get('error', {})
        message = (error.get('message', '') if isinstance(error, dict) else '')
        message = terminal.get('message', message)
        return isinstance(message, str) and bool(CAPACITY.search(message))
    if legacy:
        line = _terminal_line(text)
        return line is not None and bool(ERROR_PREFIX.match(line) and CAPACITY.search(line))
    return False


def inspect_log(window: bytes, phase: str, *, started_at: float, now: float,
                interval: float = RETRY_INTERVAL,
                budget: float = WALL_BUDGET, status_text: str = "",
                exit_code: int = 1) -> dict:
    """Decide phase completion and a capacity retry's *wait*, never a launch.

    Capacity is acted on immediately: retry is true and ``waitSeconds`` is the
    sleep to perform after each failure, before the next fresh attempt. A
    long-running attempt cannot shorten the wait.
    """
    numbers = dict(started_at=started_at, now=now, interval=interval, budget=budget)
    for name, value in numbers.items():
        if value is not None and (not isinstance(value, (int, float))
                                  or isinstance(value, bool)
                                  or not math.isfinite(value)):
            raise WrapperError(f'invalid {name}')
    if now < started_at or interval <= 0 or budget <= 0:
        raise WrapperError('invalid retry timing')

    text = window.decode('utf-8', errors='replace')
    done = phase_is_done(status_text, phase)
    capacity = exit_code != 0 and has_terminal_capacity(text)
    wait = 0.0
    retry = False
    if done:
        reason = 'phase-done'
    elif not capacity:
        reason = 'no-terminal-capacity'
    elif now - started_at >= budget:
        reason = 'wall-budget'
    else:
        wait = interval
        if now - started_at + wait >= budget:
            wait, reason = 0.0, 'wall-budget'
        else:
            retry, reason = True, 'terminal-capacity'
    return dict(phaseDone=done, terminalCapacity=capacity, retry=retry,
                reason=reason, waitSeconds=round(wait, 3), now=now)


def read_log_window(path: str | Path, after_bytes: int) -> tuple[bytes, int]:
    """Read a bounded window starting at after_bytes from a regular log file."""
    if after_bytes < 0:
        raise WrapperError('invalid log offset')
    fd = os.open(str(path), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise WrapperError('log must be a regular file')
        with os.fdopen(fd, 'rb') as stream:
            fd = -1
            stream.seek(0, os.SEEK_END)
            size = stream.tell()
            if after_bytes > size:
                raise WrapperError('log offset beyond end of file')
            stream.seek(after_bytes)
            window = stream.read(MAX_LOG_BYTES)
    finally:
        if fd >= 0:
            os.close(fd)
    return window, after_bytes + len(window)


# --------------------------------------------------------------------------
# Handoff checkout

def validate_branch(branch: str, repo: Path | None = None) -> str:
    if not isinstance(branch, str) or not (1 <= len(branch) <= 200):
        raise WrapperError('invalid branch name')
    if branch == 'HEAD' or '@{' in branch or '..' in branch:
        raise WrapperError('invalid branch name')
    if BRANCH.fullmatch(branch) is None:
        raise WrapperError('invalid branch name')
    parts = branch.split('/')
    if any(p in ('', '.', '..') or p.startswith('.') or p.endswith('.lock')
           for p in parts):
        raise WrapperError('invalid branch name')
    if repo is not None:
        # Real Git validation before any fetch; a '@{-1}' expansion must not
        # silently become a different ref, and a trailing dot is refused here.
        if _git(repo, 'check-ref-format', '--branch', branch) != branch:
            raise WrapperError('invalid branch name')
    return branch


def validate_sha(sha: str) -> str:
    if not isinstance(sha, str) or SHA.fullmatch(sha) is None:
        raise WrapperError('full lowercase 40-hex SHA required')
    return sha


def _git(repo: Path, *args: str, raw: bool = False) -> bytes | str:
    try:
        result = subprocess.run(['git', '-C', str(repo), *args],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                timeout=GIT_TIMEOUT, check=False)
    except (OSError, subprocess.SubprocessError):
        raise WrapperError('git command failed: ' + args[0]) from None
    if result.returncode != 0:
        raise WrapperError('git command refused: ' + args[0])
    data = result.stdout or b''
    return data if raw else data.decode('utf-8', errors='replace').strip()


def handoff_checkout(repo: str | Path, branch: str, sha: str) -> dict:
    """Fetch one explicit ref, verify it, then check out without tracking.

    All validation and the dirty-worktree refusal happen before any mutation.
    No global refspec expansion, reset, clean, or force push is used. One exact
    remote.origin.fetch entry is added for this branch so ``@{upstream}`` really
    resolves to the verified commit; existing refspecs are left untouched.
    """
    repo = Path(repo).absolute()
    if not repo.is_dir() or repo.is_symlink():
        raise WrapperError('repo must be an existing worktree')
    if _git(repo, 'rev-parse', '--is-inside-work-tree') != 'true':
        raise WrapperError('not a git worktree')
    branch = validate_branch(branch, repo)
    sha = validate_sha(sha)
    if _git(repo, 'status', '--porcelain', '--untracked-files=all', raw=True).strip():
        raise WrapperError('worktree must be clean before checkout')

    remote_ref = 'refs/remotes/origin/' + branch
    source_ref = 'refs/heads/' + branch
    # One explicit refspec only; no configured/global refspec expansion.
    _git(repo, 'fetch', '--no-tags', 'origin', source_ref + ':' + remote_ref)
    if _git(repo, 'rev-parse', remote_ref) != sha:
        raise WrapperError('fetched commit does not match expected SHA')

    # Exact, idempotent fetch entry: branch.remote/merge alone cannot resolve
    # @{upstream} in a develop-only single-branch clone.
    fetch_spec = '+' + source_ref + ':' + remote_ref
    existing = _git(repo, 'config', '--local', '--get-all',
                    'remote.origin.fetch', raw=True).decode('utf-8', 'replace').splitlines()
    if fetch_spec not in existing:
        _git(repo, 'config', '--local', '--add', 'remote.origin.fetch', fetch_spec)

    local = subprocess.run(['git', '-C', str(repo), 'show-ref', '--verify',
                            '--quiet', 'refs/heads/' + branch],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           timeout=GIT_TIMEOUT, check=False)
    if local.returncode == 0:
        if _git(repo, 'rev-parse', 'refs/heads/' + branch) != sha:
            raise WrapperError('existing local branch is not at expected SHA')
        # --no-guess stops `switch` from DWIM-creating a short branch from a
        # remote-tracking ref with the same suffix (e.g. kody/feature -> feature).
        _git(repo, 'switch', '--no-guess', branch)
    else:
        # --no-track is required: a single-branch clone cannot infer tracking.
        _git(repo, 'switch', '--no-guess', '--no-track', '-c', branch, sha)
    _git(repo, 'config', '--local', 'branch.' + branch + '.remote', 'origin')
    _git(repo, 'config', '--local', 'branch.' + branch + '.merge', source_ref)

    upstream = _git(repo, 'rev-parse', '@{upstream}')
    if upstream != sha:
        raise WrapperError('upstream does not resolve to expected SHA')
    return dict(branch=branch, sha=sha, remote='origin', merge=source_ref,
                upstream=upstream, fetchSpec=fetch_spec)


# --------------------------------------------------------------------------
# safe-run

def _safe_out_dir(out_dir: str | Path) -> Path:
    path = Path(out_dir).expanduser()
    if not path.is_absolute():
        path = Path.cwd() / path
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        raise WrapperError('out-dir must be a real directory')
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    return path


def _write_private(path: Path, text: str) -> None:
    """Mode 0600 and O_NOFOLLOW: never write through a substituted symlink."""
    try:
        fd = os.open(str(path), os.O_WRONLY | os.O_CREAT | os.O_TRUNC
                     | os.O_NOFOLLOW, 0o600)
        os.fchmod(fd, 0o600)
    except OSError:
        raise WrapperError('unsafe output file: ' + path.name) from None
    with os.fdopen(fd, 'w', encoding='utf-8') as stream:
        stream.write(text)


def _group_alive(pgid: int) -> bool:
    """Bounded /proc scan; a zombie descendant cannot hold a pipe open."""
    proc_root = Path('/proc')
    if proc_root.is_dir():
        try:
            entries = list(proc_root.iterdir())
        except OSError:
            return True
        for entry in entries:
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


def _terminate_group(pgid: int) -> None:
    """TERM then KILL the whole session with a bounded wait, reaping descendants."""
    deadline = time.monotonic() + TEARDOWN_SECONDS
    for sig, grace in ((signal.SIGTERM, GRACE_SECONDS), (signal.SIGKILL, TEARDOWN_SECONDS)):
        try:
            os.killpg(pgid, sig)
        except ProcessLookupError:
            break
        until = min(time.monotonic() + grace, deadline)
        while time.monotonic() < until:
            if not _group_alive(pgid):
                return
            time.sleep(0.02)


def safe_run(command: list[str], out_dir: str | Path,
             timeout: float = DEFAULT_TIMEOUT,
             *, env: dict[str, str] | None = None) -> int:
    """Run one bounded child group; mask output/evidence; keep the exit code.

    An explicit positive finite timeout is honored in full: real phases take
    2400-9000 seconds and are never silently shortened. Output is bounded
    *while* it is collected, so a verbose child cannot exhaust memory or fill
    an unbounded pipe. The child group is torn down on timeout, including
    descendants that inherited the pipe write ends.
    """
    if not command:
        raise WrapperError('safe-run requires a command')
    if (not isinstance(timeout, (int, float)) or isinstance(timeout, bool)
            or not math.isfinite(timeout)):
        raise WrapperError('invalid timeout')
    timeout = float(timeout)
    if timeout <= 0:
        raise WrapperError('timeout must be positive')
    out = _safe_out_dir(out_dir)

    mask_env = dict(os.environ if env is None else env)
    for number, (arg, value) in enumerate(zip(command, command[1:])):
        if arg.startswith('-') and '=' not in arg and SECRET_FLAG.search(arg):
            mask_env['SECRET_ARG_' + str(number)] = value
    started = time.monotonic()
    deadline = started + timeout
    buffers: dict[str, bytearray] = {'stdout': bytearray(), 'stderr': bytearray()}
    truncated = dict(stdout=False, stderr=False)
    try:
        proc = subprocess.Popen(command, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, env=env,
                                start_new_session=True)
    except OSError:
        raise WrapperError('safe-run could not start the command') from None

    interrupted = []
    previous = {}
    def interrupt(signum, _frame):
        interrupted.append(signum)
    for sig in (signal.SIGINT, signal.SIGTERM):
        previous[sig] = signal.signal(sig, interrupt)
    selector = selectors.DefaultSelector()
    try:
        for name in ('stdout', 'stderr'):
            stream = getattr(proc, name)
            if stream is not None:
                os.set_blocking(stream.fileno(), False)
                selector.register(stream, selectors.EVENT_READ, name)
        timed_out = False
        cleaning = False
        exit_at: float | None = None
        drain_deadline: float | None = None
        while True:
            now = time.monotonic()
            if not cleaning and (interrupted or now >= deadline):
                timed_out = not interrupted
                cleaning = True
                _terminate_group(proc.pid)
                drain_deadline = now + TEARDOWN_SECONDS + GRACE_SECONDS
            if proc.poll() is not None and not cleaning:
                if exit_at is None:
                    exit_at = now
                elif now - exit_at >= GRACE_SECONDS:
                    # Leader exited but a descendant still holds a pipe.
                    cleaning = True
                    _terminate_group(proc.pid)
                    drain_deadline = now + TEARDOWN_SECONDS + GRACE_SECONDS
            if cleaning and drain_deadline is not None and now >= drain_deadline:
                break
            for key, _ in selector.select(0.05):
                chunk = key.fileobj.read(65536)
                if chunk:
                    sink = buffers[key.data]
                    sink.extend(chunk)
                    if len(sink) > MAX_TEXT:
                        truncated[key.data] = True
                        del sink[:-MAX_TEXT]  # terminal events survive verbose tool output
                else:
                    selector.unregister(key.fileobj)
            if not cleaning and proc.poll() is not None and not selector.get_map():
                break
    finally:
        selector.close()
        _terminate_group(proc.pid)  # also reap descendants that closed their pipes
        try:
            proc.wait(timeout=0.1)
        except subprocess.TimeoutExpired:
            raise WrapperError('child group did not terminate') from None
        for name in ('stdout', 'stderr'):
            stream = getattr(proc, name)
            if stream is not None:
                try:
                    stream.close()
                except OSError:
                    pass
        for sig, handler in previous.items():
            signal.signal(sig, handler)
    status = 128 + interrupted[0] if interrupted else (124 if timed_out else proc.returncode)
    if status < 0:
        status = 128 - status
    duration = time.monotonic() - started

    def decoded(name: str) -> str:
        text = bytes(buffers[name]).decode('utf-8', 'replace')
        if truncated[name]:
            # The crop may split an email/token or a multiline secret. Skip
            # every possible secret suffix, then the remaining partial line.
            # Later complete lines (including terminal JSON events) survive.
            overlap = max((len(s) - 1 for s in _env_spellings(mask_env)), default=0)
            boundary = text.find('\n', overlap)
            if boundary < 0:
                return '[OUTPUT SUPPRESSED: capture limit exceeded]\n'
            text = text[boundary + 1:]
        # Masking can expand short addresses. Bound only after masking so
        # cropping cannot expose a fragment of an unmasked value.
        return mask_text(text, mask_env).encode('utf-8')[-MAX_TEXT:].decode('utf-8', 'ignore')

    safe_stdout = decoded('stdout')
    safe_stderr = decoded('stderr')
    _write_private(out / 'stdout.txt', safe_stdout)
    _write_private(out / 'stderr.txt', safe_stderr)
    evidence = dict(schemaVersion=1, command=mask_command(command, env),
                    exitCode=status, timedOut=timed_out, timeout=timeout,
                    outputTruncated=truncated,
                    durationSeconds=round(duration, 3), masked=True)
    _write_private(out / 'evidence.json',
                   json.dumps(evidence, indent=2, ensure_ascii=False) + '\n')
    sys.stdout.write(safe_stdout)
    sys.stderr.write(safe_stderr)
    return status


# --------------------------------------------------------------------------
# CLI

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog='task-wrapper.py', description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest='command')

    sub.add_parser('mask', help='mask stdin before file content reaches a reader')

    lit = sub.add_parser('validate-literal', help='literal containment check')
    lit.add_argument('--text', required=True)
    lit.add_argument('--expected', required=True)
    lit.add_argument('--mode', choices=('artifact', 'exact'), default='artifact')

    checkout = sub.add_parser('handoff-checkout', help='safe branch checkout')
    checkout.add_argument('--repo', required=True)
    checkout.add_argument('--branch', required=True)
    checkout.add_argument('--sha', required=True)

    run = sub.add_parser('safe-run', help='bounded, masked child execution')
    # Deliberately NOT argparse-required: --help must work with no positional.
    run.add_argument('--out-dir')
    run.add_argument('--timeout', type=float, default=DEFAULT_TIMEOUT)
    run.add_argument('cmd', nargs=argparse.REMAINDER)

    status = sub.add_parser('phase-done', help='exact STATUS marker check')
    status.add_argument('--status-file', required=True)
    status.add_argument('--phase', required=True)

    inspect = sub.add_parser('inspect', help='phase/capacity/retry decision')
    inspect.add_argument('--log', required=True)
    inspect.add_argument('--phase', required=True)
    inspect.add_argument('--status-file', required=True)
    inspect.add_argument('--exit-code', type=int, default=1)
    inspect.add_argument('--after-bytes', type=int)
    inspect.add_argument('--started-at', type=float, required=True)
    inspect.add_argument('--now', type=float)
    inspect.add_argument('--interval', type=float, default=RETRY_INTERVAL)
    inspect.add_argument('--budget', type=float, default=WALL_BUDGET)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command is None:
        parser.print_usage(sys.stderr)
        return 2
    try:
        if args.command == 'mask':
            # Environment secrets may contain newlines. Mask the complete
            # input so splitting it into lines cannot hide a secret match.
            sys.stdout.write(mask_text(sys.stdin.read()))
            return 0

        if args.command == 'phase-done':
            try:
                status_bytes, _ = read_log_window(args.status_file, 0)
            except FileNotFoundError:
                status_bytes = b''
            return 0 if phase_is_done(status_bytes.decode('utf-8', 'replace'), args.phase) else 1

        if args.command == 'validate-literal':
            ok = validate_literal(args.text, args.expected,
                                  artifact=args.mode == 'artifact')
            print(json.dumps(dict(ok=ok, mode=args.mode)))
            return 0 if ok else 1

        if args.command == 'handoff-checkout':
            result = handoff_checkout(args.repo, args.branch, args.sha)
            print('checked-out {branch} {sha}'.format(**result))
            return 0

        if args.command == 'safe-run':
            # Manual validation is after parse_args, so --help exits 0 first.
            if not args.out_dir:
                parser.error('--out-dir is required for safe-run')
            cmd = list(args.cmd)
            if cmd and cmd[0] == '--':
                cmd = cmd[1:]
            if not cmd:
                parser.error('safe-run requires a command after options')
            return safe_run(cmd, args.out_dir, args.timeout)

        if args.command == 'inspect':
            window, new_offset = read_log_window(args.log, args.after_bytes or 0)
            now = time.time() if args.now is None else args.now
            try:
                status_bytes, _ = read_log_window(args.status_file, 0)
            except FileNotFoundError:
                status_bytes = b''
            decision = inspect_log(
                window, args.phase, started_at=args.started_at, now=now,
                interval=args.interval,
                budget=args.budget, status_text=status_bytes.decode('utf-8', 'replace'),
                exit_code=args.exit_code)
            decision['offset'] = new_offset
            print(json.dumps(decision, sort_keys=True))
            return 0
    except (WrapperError, OSError, ValueError) as exc:
        print('task-wrapper: ' + (str(exc) if isinstance(exc, WrapperError) else 'input/output failure'), file=sys.stderr)
        return 2
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
