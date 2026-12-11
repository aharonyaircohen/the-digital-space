#!/usr/bin/python3
"""Bounded non-agent backup supervisor. Never edits code or schedules."""
import argparse
import datetime
import fcntl
import json
import os
import pathlib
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
        result = {'invocation': uuid.uuid4().hex, 'started_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                  'status': 'running', 'attempts': []}
        save(directory / 'runner-result.json', result)
        preflight_path = pathlib.Path(os.environ.get('VPS_BACKUP_PREFLIGHT_STATUS', str(directory / 'space-preflight.json')))
        def write_preflight(payload):
            payload = dict(payload)
            payload.setdefault('checked_at', datetime.datetime.now(datetime.timezone.utc).isoformat())
            save(preflight_path, payload)
            return payload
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
            if recover():
                result['status'] = 'recovery_failed'
                save(directory / 'runner-result.json', result)
                return 1
            run_preflight = preflight is not None or (len(command) >= 2 and str(command[-1]).endswith('backup.py'))
            if run_preflight:
                preflight_result = space_preflight()
                if preflight_result.get('returncode') == 10:
                    preflight_result['alert'] = (
                        f"pre-backup free-space check: insufficient space "
                        f"(free={preflight_result.get('free_bytes')}, required={preflight_result.get('required_bytes')})"
                    )
                    write_preflight(preflight_result)
                    result['status'] = 'skipped_insufficient_space'
                    result['space_preflight'] = preflight_result
                    save(directory / 'runner-result.json', result)
                    return 1
                if preflight_result.get('returncode') != 0:
                    preflight_result['alert'] = (
                        f"pre-backup free-space check: error "
                        f"(returncode={preflight_result.get('returncode')}, error={preflight_result.get('error')})"
                    )
                    write_preflight(preflight_result)
                    result['status'] = 'preflight_error'
                    result['space_preflight'] = preflight_result
                    save(directory / 'runner-result.json', result)
                    return 1
                write_preflight(preflight_result)
            for number in (1, 2):
                attempt = {'number': number, 'status': 'running'}
                result['attempts'].append(attempt)
                save(directory / 'runner-result.json', result)
                try:
                    proc = subprocess.Popen(command, stdout=log, stderr=log, start_new_session=True)
                    attempt['returncode'] = proc.wait(timeout=timeout)
                except (OSError, subprocess.TimeoutExpired, Terminated) as exc:
                    if 'proc' in locals() and proc.poll() is None:
                        os.killpg(proc.pid, signal.SIGKILL)
                        proc.wait()
                    attempt['returncode'] = 143 if isinstance(exc, Terminated) else 124
                finally:
                    attempt['recovery_returncode'] = recover()
                attempt['status'] = 'success' if attempt['returncode'] == 0 and attempt['recovery_returncode'] == 0 else 'failed'
                save(directory / 'runner-result.json', result)
                if attempt['returncode'] == 143:
                    result['status'] = 'terminated'
                    save(directory / 'runner-result.json', result)
                    return 143
                if attempt['status'] == 'success' or attempt['recovery_returncode']:
                    break
            result['status'] = 'success' if attempt['status'] == 'success' else 'failed'
            result['finished_at'] = datetime.datetime.now(datetime.timezone.utc).isoformat()
            save(directory / 'runner-result.json', result)
            return 0 if result['status'] == 'success' else 1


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
    parser.add_argument('action', choices=['launch', 'work'])
    args = parser.parse_args()
    return launch() if args.action == 'launch' else work(WF, BACKUP, BACKUP + ['recover'])


if __name__ == '__main__':
    sys.exit(main())
