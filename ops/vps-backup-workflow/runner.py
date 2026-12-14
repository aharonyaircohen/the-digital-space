#!/usr/bin/python3
"""Bounded non-agent backup supervisor. Never edits code or schedules."""
import argparse
import datetime
import fcntl
import json
import math
import os
import pathlib
import re
import signal
import subprocess
import sys
import uuid

WF = pathlib.Path(os.environ.get('VPS_BACKUP_WORKFLOW', str(pathlib.Path(os.environ.get('VPS_BACKUP_BASE', '/srv/vps-backups')) / 'workflow')))
BACKUP = ['/usr/bin/python3', str(WF / 'backup.py')]


def save(path, data):
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(data, indent=2))
    tmp.replace(path)


class Terminated(BaseException):
    pass


GIB = 10 * 1024 ** 3
TERMINAL_STATUSES = frozenset(('success', 'skipped_insufficient_space',
                              'preflight_timeout', 'preflight_error', 'timeout',
                              'failed', 'recovery_failed', 'terminated', 'runner_error'))


def now():
    return datetime.datetime.now(datetime.timezone.utc)


def save_result(directory, result):
    # Publish history first, so a latest pointer always has a matching record.
    history = directory / 'runner-results'
    history.mkdir(mode=0o700, exist_ok=True)
    save(history / (result['invocation'] + '.json'), result)
    save(directory / 'runner-result.json', result)


def finish(directory, result, status, exit_code):
    result.update(status=status, finished_at=now().isoformat(), exit_code=exit_code)
    save_result(directory, result)
    # stdout is captured by systemd's journal, independently of submission ok.
    print(json.dumps({key: result[key] for key in
                      ('invocation', 'status', 'started_at', 'finished_at', 'exit_code')}), flush=True)
    return exit_code


def read_status(directory, invocation=None, max_age=26 * 3600):
    """Read results only. Zero means a fresh, completed, verified runner success."""
    if not math.isfinite(max_age) or max_age <= 0:
        return {'status': 'invalid_max_age'}, 3
    if invocation is not None and not re.fullmatch('[0-9a-f]{32}', invocation):
        return {'status': 'invalid_invocation'}, 3
    path = (directory / 'runner-results' / (invocation + '.json') if invocation
            else directory / 'runner-result.json')
    try:
        result = json.loads(path.read_text())
        if not isinstance(result, dict):
            raise ValueError()
        run_id = result.get('invocation')
        if not isinstance(run_id, str) or not re.fullmatch('[0-9a-f]{32}', run_id):
            raise ValueError()
        if invocation and run_id != invocation:
            raise ValueError()
        status = result.get('status')
        if status != 'running' and status not in TERMINAL_STATUSES:
            raise ValueError()
        started = datetime.datetime.fromisoformat(result['started_at'])
        if started.utcoffset() is None:
            raise ValueError()
        timestamp = started
        if status != 'running':
            timestamp = datetime.datetime.fromisoformat(result['finished_at'])
            if timestamp.utcoffset() is None or timestamp < started:
                raise ValueError()
            if type(result.get('exit_code')) is not int:
                raise ValueError()
            if (result['exit_code'] == 0) != (status == 'success'):
                raise ValueError()
        attempts = result['attempts']
        if not isinstance(attempts, list):
            raise ValueError()
        if status == 'success':
            if not attempts or not isinstance(attempts[-1], dict):
                raise ValueError()
            attempt = attempts[-1]
            if (attempt.get('status') != 'success' or
                    type(attempt.get('returncode')) is not int or attempt['returncode'] != 0 or
                    type(attempt.get('recovery_returncode')) is not int or attempt['recovery_returncode'] != 0):
                raise ValueError()
        age = (now() - timestamp).total_seconds()
        if started > now() or age < 0:
            raise ValueError()
        if age > max_age:
            return {'status': 'stale_result', 'result': result}, 3
        return result, 0 if status == 'success' else 2 if status == 'running' else 1
    except FileNotFoundError:
        return {'status': 'missing_result'}, 3
    except (OSError, ValueError, TypeError, KeyError, OverflowError):
        return {'status': 'invalid_result'}, 3


def validate_space_payload(payload, returncode):
    """Validate the shared space rule without dropping any extra JSON fields.

    A newest-sidecar report must satisfy required = 2 * last_tar_bytes + 10 GiB
    with matching peak/headroom fields. The strict occupied fallback must keep
    required = occupied_disk_bytes. Missing basis means the fallback (older
    installed backup.py), and rc10 still means insufficient space.
    """
    if not isinstance(payload, dict):
        raise ValueError('preflight output must be an object')
    for key in ('free_bytes', 'occupied_disk_bytes', 'required_bytes'):
        if type(payload.get(key)) is not int or payload[key] < 0:
            raise ValueError('invalid preflight byte counts')
    if type(payload.get('sufficient')) is not bool:
        raise ValueError('invalid preflight sufficient flag')
    basis = payload.get('basis', 'occupied-fallback')
    if basis not in ('newest-sidecar', 'occupied-fallback'):
        raise ValueError('invalid preflight basis')
    if basis == 'newest-sidecar':
        last = payload.get('last_tar_bytes')
        if type(last) is not int or last < 0:
            raise ValueError('invalid preflight last tar bytes')
        if (payload.get('estimated_peak') != 2 * last or
                payload.get('headroom') != GIB):
            raise ValueError('inconsistent preflight formula')
        expected = 2 * last + GIB
    else:
        if payload.get('last_tar_bytes') is not None:
            raise ValueError('fallback must not report last tar bytes')
        expected = payload['occupied_disk_bytes']
    if payload['required_bytes'] != expected:
        raise ValueError('inconsistent preflight result')
    if (payload['sufficient'] != (payload['free_bytes'] >= payload['required_bytes']) or
            payload['sufficient'] != (returncode == 0)):
        raise ValueError('inconsistent preflight result')
    return payload


def work(directory, command, recovery, timeout=3600, recovery_timeout=180, preflight=None, preflight_timeout=600):
    previous = {sig: signal.getsignal(sig) for sig in (signal.SIGTERM, signal.SIGINT)}
    try:
        return supervise(directory, command, recovery, timeout, recovery_timeout, preflight, preflight_timeout)
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)


def supervise(directory, command, recovery, timeout, recovery_timeout, preflight, preflight_timeout):
    os.umask(0o077)
    def terminate(signum, frame):
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        raise Terminated()
    signal.signal(signal.SIGTERM, terminate)
    signal.signal(signal.SIGINT, terminate)
    with (directory / 'runner.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 75
        result = {'invocation': uuid.uuid4().hex, 'started_at': now().isoformat(),
                  'status': 'running', 'attempts': []}
        save_result(directory, result)
        preflight_path = pathlib.Path(os.environ.get('VPS_BACKUP_PREFLIGHT_STATUS', str(directory / 'space-preflight.json')))
        def write_preflight(payload):
            payload = dict(payload)
            payload.setdefault('checked_at', datetime.datetime.now(datetime.timezone.utc).isoformat())
            save(preflight_path, payload)
            return payload
        try:
            with (directory / 'runner.log').open('ab', buffering=0) as log:
                def recover():
                    child = None
                    try:
                        child = subprocess.Popen(recovery, stdout=log, stderr=log, start_new_session=True)
                        return child.wait(timeout=recovery_timeout)
                    except (OSError, subprocess.TimeoutExpired, Terminated) as exc:
                        if child is not None:
                            try:
                                os.killpg(child.pid, signal.SIGKILL)
                            except ProcessLookupError:
                                pass
                            child.wait()
                        return 143 if isinstance(exc, Terminated) else 1
                def space_preflight():
                    preflight_cmd = preflight if preflight is not None else (command + ['space-preflight'])
                    proc = None
                    try:
                        proc = subprocess.Popen(preflight_cmd, stdout=subprocess.PIPE, stderr=log, start_new_session=True)
                        out, _ = proc.communicate(timeout=preflight_timeout)
                        payload = json.loads(out.decode())
                        if not isinstance(payload, dict):
                            raise ValueError('preflight output must be an object')
                        payload['returncode'] = proc.returncode
                        payload['timeout'] = False  # only our TimeoutExpired handler sets this
                        if proc.returncode in (0, 10):
                            validate_space_payload(payload, proc.returncode)
                    except (OSError, ValueError, subprocess.TimeoutExpired, Terminated) as exc:
                        if proc is not None and proc.poll() is None:
                            try:
                                os.killpg(proc.pid, signal.SIGKILL)
                            except ProcessLookupError:
                                pass
                            proc.wait()
                        if isinstance(exc, Terminated):
                            payload = {'returncode': 143, 'error': 'preflight terminated'}
                        elif isinstance(exc, subprocess.TimeoutExpired):
                            payload = {'returncode': 124, 'error': 'preflight timed out', 'timeout': True}
                        else:
                            payload = {'returncode': 1, 'error': str(exc)}
                    finally:
                        if proc is not None and getattr(proc, 'stdout', None) is not None:
                            proc.stdout.close()
                    payload['checked_at'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
                    payload.setdefault('alert', '')
                    for key in ('free_bytes', 'occupied_disk_bytes', 'required_bytes', 'sufficient'):
                        payload.setdefault(key, None)
                    return payload
                recovery_code = recover()
                if recovery_code:
                    result['recovery_returncode'] = recovery_code
                    return finish(directory, result, 'terminated' if recovery_code == 143 else 'recovery_failed',
                                  143 if recovery_code == 143 else 1)
                run_preflight = preflight is not None or (len(command) >= 2 and str(command[-1]).endswith('backup.py'))
                if run_preflight:
                    preflight_result = space_preflight()
                    if preflight_result.get('returncode') == 10:
                        preflight_result['alert'] = (
                            f"pre-backup free-space check: insufficient space "
                            f"(free={preflight_result.get('free_bytes')}, required={preflight_result.get('required_bytes')})"
                        )
                        write_preflight(preflight_result)
                        result['space_preflight'] = preflight_result
                        return finish(directory, result, 'skipped_insufficient_space', 1)
                    if preflight_result.get('returncode') != 0:
                        preflight_result['alert'] = (
                            f"pre-backup free-space check: error "
                            f"(returncode={preflight_result.get('returncode')}, error={preflight_result.get('error')})"
                        )
                        write_preflight(preflight_result)
                        result['space_preflight'] = preflight_result
                        status = ('preflight_timeout' if preflight_result.get('timeout') else
                                  'terminated' if preflight_result.get('returncode') == 143 else 'preflight_error')
                        return finish(directory, result, status, 143 if status == 'terminated' else 1)
                    write_preflight(preflight_result)
                for number in (1, 2):
                    attempt = {'number': number, 'status': 'running'}
                    result['attempts'].append(attempt)
                    save_result(directory, result)
                    proc = None
                    try:
                        proc = subprocess.Popen(command, stdout=log, stderr=log, start_new_session=True)
                        attempt['returncode'] = proc.wait(timeout=timeout)
                    except (OSError, subprocess.TimeoutExpired, Terminated) as exc:
                        if proc is not None and proc.poll() is None:
                            os.killpg(proc.pid, signal.SIGKILL)
                            proc.wait()
                        attempt['returncode'] = (143 if isinstance(exc, Terminated) else
                                                 124 if isinstance(exc, subprocess.TimeoutExpired) else 1)
                        attempt['timeout'] = isinstance(exc, subprocess.TimeoutExpired)
                    finally:
                        attempt['recovery_returncode'] = recover()
                    attempt['status'] = 'success' if attempt['returncode'] == 0 and attempt['recovery_returncode'] == 0 else 'failed'
                    save_result(directory, result)
                    if attempt['returncode'] == 143 or attempt['recovery_returncode'] == 143:
                        return finish(directory, result, 'terminated', 143)
                    if attempt['status'] == 'success' or attempt['recovery_returncode']:
                        break
                status = ('success' if attempt['status'] == 'success' else
                          'recovery_failed' if attempt['recovery_returncode'] else
                          'timeout' if attempt.get('timeout') else 'failed')
                return finish(directory, result, status, 0 if status == 'success' else 1)
        except Terminated:
            return finish(directory, result, 'terminated', 143)
        except Exception as exc:
            result['error_type'] = type(exc).__name__
            return finish(directory, result, 'runner_error', 1)



def launch():
    # Fixed unit name rejects overlapping starts. No --wait: cron returns promptly.
    return subprocess.run([
        '/usr/bin/systemd-run', '--unit=vps-full-backup', '--collect',
        '--property=Type=exec', '--property=Restart=no',
        '--property=RuntimeMaxSec=4200', '--property=TimeoutStopSec=180',
        '--property=KillMode=control-group',
        '--property=ExecStopPost=/usr/bin/python3 /srv/vps-backups/workflow/backup.py recover',
        '--property=WorkingDirectory=/srv/vps-backups/workflow',
        '/usr/bin/python3', str(WF / 'runner.py'), 'work'], timeout=20).returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['launch', 'work', 'status'])
    parser.add_argument('--invocation', help='exact runner invocation ID (status only)')
    parser.add_argument('--max-age', type=float, default=26 * 3600,
                        help='maximum result age in seconds (status only; default 26 hours)')
    args = parser.parse_args()
    if args.action == 'status':
        result, code = read_status(WF, args.invocation, args.max_age)
        print(json.dumps(result))
        return code
    return launch() if args.action == 'launch' else work(WF, BACKUP, BACKUP + ['recover'])


if __name__ == '__main__':
    sys.exit(main())
