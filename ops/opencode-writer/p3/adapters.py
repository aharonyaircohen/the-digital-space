"""Environment boundaries and post-stop artifact collection."""
import json
import os
import pwd
import re
import shutil
import stat
import tempfile
import time
import uuid
from pathlib import Path

from process import run, clean_env
from write_policy import filter_patch_bytes, filter_status_bytes, HANDOFF_PATHSPECS

MAC_RUNNER = Path('/Users/yac/Projects/opencode-zen/run-job.sh')
ROOT_LAUNCHER = '/usr/local/bin/ocdev-run-job'
ROOT_PULL = '/usr/local/bin/ocdev-pull-patch'
# Below Linux's per-argument limit; also portable to the Mac runner.
MAC_PROMPT_MAX_BYTES = 120 * 1024


def read_mac_prompt(path):
    """Read once from a regular descriptor, bounded before UTF-8/argv decoding."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode):
            raise ValueError('Mac prompt must be a readable regular file')
        if metadata.st_size > MAC_PROMPT_MAX_BYTES:
            raise ValueError('Mac prompt exceeds 120 KiB argv limit')
        raw = stream.read(MAC_PROMPT_MAX_BYTES + 1)
    if len(raw) > MAC_PROMPT_MAX_BYTES:
        raise ValueError('Mac prompt exceeds 120 KiB argv limit')
    if b'\x00' in raw:
        raise ValueError('Mac prompt cannot contain NUL in argv')
    return raw.decode('utf-8')


def copy_regular(source, target, *, expected_uid, tail_bytes=None):
    source = Path(source).absolute()
    directory_fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        for part in source.parts[1:-1]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory_fd)
            os.close(directory_fd)
            directory_fd = child
        fd = os.open(source.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory_fd)
    finally:
        os.close(directory_fd)
    with os.fdopen(fd, 'rb') as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode):
            raise ValueError('artifact is not regular')
        if metadata.st_uid != expected_uid:
            raise ValueError('artifact owner mismatch')
        if tail_bytes is not None:
            stream.seek(max(0, metadata.st_size - tail_bytes))
            data = stream.read(tail_bytes)
        else:
            data = stream.read()
        if target is None:
            return data
        target.write_bytes(data)


def checked(command, directory, label, *, cwd=None, env=None, deadline=None):
    seconds = 8 if deadline is None else min(8, deadline - time.monotonic())
    if seconds <= 0:
        raise ValueError(f'{label} deadline exhausted')
    result = run(command, directory / (label + '.stdout'), directory / (label + '.stderr'),
                 seconds, cwd=cwd, env=env)
    if result.rc:
        raise ValueError(f'{label} failed: {result.rc}')
    return (directory / (label + '.stdout')).read_bytes()


def valid_patch(patch, directory, *, deadline=None):
    if not patch.is_file() or not patch.stat().st_size:
        return False
    try:
        checked(['git', 'apply', '--numstat', '--binary', str(patch)], directory, 'patch-check', deadline=deadline)
        return True
    except ValueError:
        return False


def _atomic_write_bytes(path, data):
    path = Path(path)
    tmp = path.with_name('.' + path.name + '.tmp-' + uuid.uuid4().hex)
    tmp.write_bytes(data)
    os.replace(tmp, path)
    if path.read_bytes() != data:
        raise ValueError(f'atomic write verification failed: {path.name}')


def _move_untracked_outside(root, quarantine, excluded_basenames, *, deadline):
    """Move untracked attempt files outside clone, preserving handoff files."""
    root = Path(root)
    quarantine = Path(quarantine)
    quarantine.mkdir(parents=True, exist_ok=True)
    raw_paths = checked(['git', 'ls-files', '--others', '--exclude-standard', '-z'],
                        quarantine, 'untracked', cwd=root, deadline=deadline)
    for raw in raw_paths.split(b'\0'):
        if not raw:
            continue
        if time.monotonic() >= deadline:
            return False
        rel = os.fsdecode(raw)
        if Path(rel).name in excluded_basenames:
            continue
        source = root / rel
        if not source.exists() and not source.is_symlink():
            continue
        target = quarantine / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(source), str(target))
    return True


class Adapter:
    def __init__(self, args, directory):
        self.args, self.directory = args, directory
        self.collection_ok = True
        self.last_excluded_handoff = []
        self.available_models = set()
        self._box_base = None
        self._attempt_index = 0

    def model_command(self, model=None):
        if self.args.profile == 'ocdev':
            if os.geteuid() != 0:
                raise ValueError('ocdev requires root')
            self.probe_unit = 'ocdev-probe-' + uuid.uuid4().hex
            return ['bash', str(Path(__file__).with_name('root-probe.sh')),
                    'probe' if model else 'catalog', model or '', self.probe_unit]
        command = ['opencode', '--standalone']
        return command + (['run', '--format', 'json', '--model', model,
                           'Reply with exactly KOD_PROBE_OK. Answer only; do not use tools.']
                          if model else ['models'])

    def run_owned(self, command, out, err, seconds, unit, label, stop_seconds):
        """One finalization path for every owned unit, including normal leader exit."""
        d = self.directory
        quiescent = None
        def finalize():
            nonlocal quiescent
            if quiescent is not None:
                return
            stopped = run(['systemctl', 'stop', unit], d / (label + '.stop.stdout'),
                          d / (label + '.stop.stderr'), stop_seconds, teardown_seconds=.2)
            state = run(['systemctl', 'show', unit, '--property=LoadState', '--property=ActiveState'],
                        d / (label + '.state.stdout'), d / (label + '.state.stderr'), 3)
            fields = dict(line.split('=', 1) for line in
                          (d / (label + '.state.stdout')).read_text(errors='replace').splitlines()
                          if '=' in line)
            # Stop's exit alone cannot establish quiescence. Conversely a failed stop
            # is safe only when this independent successful query proves inactivity.
            quiescent = state.rc == 0 and (fields.get('ActiveState') == 'inactive' or
                                          fields.get('LoadState') == 'not-found')
            (d / (label + '.finalization.json')).write_text(json.dumps({
                'unit': unit, 'stop': vars(stopped), 'state': vars(state),
                'quiescent': quiescent}, indent=2) + '\n')
        result = run(command, out, err, seconds, on_stop=finalize)
        finalize()
        (d / (label + '.process.json')).write_text(json.dumps(vars(result)) + '\n')
        if not quiescent:
            result.reason = 'unit-not-quiescent'
        return result

    def run_model(self, model, out, err, seconds):
        command = self.model_command(model)
        if self.args.profile == 'ocdev':
            return self.run_owned(command, out, err, seconds, self.probe_unit,
                                  self.probe_unit, 2.5)
        return run(command, out, err, seconds)

    def validate_write(self):
        a = self.args
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', a.job):
            raise ValueError('invalid job id')
        if not re.fullmatch(r'[0-9a-fA-F]{7,40}', a.sha):
            raise ValueError('invalid base sha')
        if not a.prompt.is_file():
            raise ValueError('prompt must be a readable regular file')
        if a.profile != 'mac':
            a.prompt.read_text()
        if a.profile == 'ocdev':
            if os.geteuid() != 0 or not a.prompt.resolve().is_relative_to('/home/ocdev/in'):
                raise ValueError('root ocdev prompt must be under /home/ocdev/in')
            checked(['runuser', '-u', 'ocdev', '--', 'test', '-r', str(a.prompt.resolve())],
                    self.directory, 'prompt-readable')
        elif a.profile == 'mac':
            if not a.mac_contract:
                raise ValueError('Mac runner argument contract must be explicitly user-verified')
            contract = json.loads(a.mac_contract.read_text())
            if (not isinstance(contract, dict) or not isinstance(contract.get('verified_by'), str)
                    or not contract['verified_by'].strip() or not isinstance(contract.get('argv'), list)):
                raise ValueError('Mac contract requires verified_by and argv')
            allowed = {'{prompt}', '{sha}', '{model}', '{job}'}
            if not all(isinstance(s, str) and ('{' not in s or s in allowed) for s in contract['argv']):
                raise ValueError('invalid Mac argument contract')
            self.mac_prompt = read_mac_prompt(a.prompt)
            self.contract = contract
        elif a.profile == 'box':
            root = Path(checked(['git', 'rev-parse', '--show-toplevel'], self.directory,
                                'worktree', cwd=a.cwd).decode().strip()).resolve()
            if self.directory == root or root in self.directory.parents:
                raise ValueError('artifact directory must be outside Git worktree')
            self.root = root
            self._box_base = checked(['git', 'rev-parse', '--verify', a.sha + '^{commit}'],
                                     self.directory, 'base-resolve', cwd=self.root).decode().strip()
            head = checked(['git', 'rev-parse', 'HEAD'], self.directory, 'head', cwd=self.root).decode().strip()
            if head != self._box_base:
                raise ValueError('worktree HEAD must match requested base')
            # Fail closed on dirty/unowned initial trees.
            status = checked(['git', 'status', '--porcelain=v1', '--untracked-files=all'],
                             self.directory, 'initial-status', cwd=self.root)
            filtered, excluded = filter_status_bytes(status)
            if filtered.strip():
                raise ValueError('dirty worktree before write; refusing to overwrite unknown changes')
            # Excluded handoff files may exist; they are left in place.
            self.last_excluded_handoff = excluded

    def prepare_next_attempt(self):
        """Restore exact base for box retries after verified save. No git clean."""
        if self.args.profile != 'box':
            return True
        if not self._box_base or time.monotonic() >= getattr(self, 'deadline', float('inf')):
            return False
        d = self.directory
        if not self.collection_ok or not getattr(self, 'saved_attempt', False):
            return False
        try:
            preparation_end = min(getattr(self, 'deadline', float('inf')), time.monotonic() + 8)
            # Quarantine untracked edits before restoring tracked paths: hard
            # reset could otherwise remove an untracked obstruction. Guarded
            # protocol files remain untouched in both the index and worktree.
            quarantine = d / f'quarantine-{self._attempt_index:02d}'
            if not _move_untracked_outside(self.root, quarantine, {'WRITER-RESULT.json', 'WRITER-REQUEST.json'}, deadline=preparation_end):
                return False
            checked(['git', 'restore', '--source=' + self._box_base, '--staged', '--worktree',
                     *HANDOFF_PATHSPECS], d, f'reset-{self._attempt_index:02d}', cwd=self.root, deadline=preparation_end)
            # Verify tree is clean except allowed handoff files.
            status = checked(['git', 'status', '--porcelain=v1', '--untracked-files=all'],
                             d, f'post-reset-status-{self._attempt_index:02d}', cwd=self.root, deadline=preparation_end)
            filtered, _ = filter_status_bytes(status)
            if filtered.strip():
                (d / f'reset-verify-{self._attempt_index:02d}.txt').write_text(filtered.decode('utf-8', errors='replace'))
                return False
            return True
        except ValueError as exc:
            (d / f'reset-error-{self._attempt_index:02d}.txt').write_text(str(exc))
            return False

    def _save_patch_and_status(self, patch_bytes, status_bytes, patch_path, status_path):
        patch_bytes, excluded_patch = filter_patch_bytes(patch_bytes)
        status_bytes, excluded_status = filter_status_bytes(status_bytes)
        excluded = list(getattr(self, 'last_excluded_handoff', []) or [])
        for item in excluded_patch + excluded_status:
            if item not in excluded:
                excluded.append(item)
        self.last_excluded_handoff = excluded
        _atomic_write_bytes(Path(patch_path), patch_bytes)
        _atomic_write_bytes(Path(status_path), status_bytes)
        # Verify saved bytes.
        if Path(patch_path).read_bytes() != patch_bytes:
            raise ValueError('patch verification failed')
        if Path(status_path).read_bytes() != status_bytes:
            raise ValueError('status verification failed')
        return patch_bytes, status_bytes

    def write_attempt(self, model, remaining, *, patch_path, status_path):
        """Run one writer attempt and collect immutable artifacts."""
        self.collection_ok = True
        self.saved_attempt = False
        self.last_patch_valid = False
        self.collection_deadline = None
        self.last_excluded_handoff = []
        self._attempt_index += 1
        self.write_diagnostics = b''
        self.collected_patch = self.directory / f'collected-{self._attempt_index:02d}.patch'
        self.collected_status = self.directory / f'collected-{self._attempt_index:02d}.status'
        result = self._write(model, remaining)
        # Collection uses distinct paths; earlier verified patches stay intact.
        try:
            patch_bytes = self.collected_patch.read_bytes() if self.collected_patch.is_file() else b''
        except OSError:
            patch_bytes = b''
        try:
            status_bytes = self.collected_status.read_bytes() if self.collected_status.is_file() else b''
        except OSError:
            status_bytes = b''
        try:
            patch_bytes, status_bytes = self._save_patch_and_status(patch_bytes, status_bytes, patch_path, status_path)
            self.saved_attempt = self.collection_ok
        except (OSError, ValueError) as exc:
            (self.directory / f'preserve-error-{self._attempt_index:02d}.txt').write_text(str(exc))
            self.collection_ok = False
        if self.collection_ok:
            _atomic_write_bytes(self.directory / 'status-after.txt', status_bytes)
            self.last_patch_valid = bool(patch_bytes) and valid_patch(
                Path(patch_path), self.directory, deadline=self.collection_deadline)
            if patch_bytes and not self.last_patch_valid:
                # Saved bytes remain available, but an invalid/unvalidated
                # partial is never sufficient authorization to restore a tree.
                self.collection_ok = False
                self.saved_attempt = False
            elif self.last_patch_valid:
                _atomic_write_bytes(self.directory / 'latest.patch', patch_bytes)
        return result

    def write(self, model, remaining):
        """Compatibility wrapper for single-write callers."""
        patch_path = self.directory / 'latest.patch'
        status_path = self.directory / 'status-after.txt'
        return self.write_attempt(model, remaining, patch_path=patch_path, status_path=status_path)

    def _write(self, model, remaining):
        a, d = self.args, self.directory
        env = clean_env()
        if a.profile == 'ocdev':
            # A fresh unpredictable suffix prevents a failed duplicate launch from
            # stopping another task that happened to use the requested human label.
            self.owned_job = a.job[:47] + '-' + uuid.uuid4().hex
            (d / 'job.json').write_text(json.dumps({'requested': a.job, 'owned': self.owned_job}) + '\n')
            command = [ROOT_LAUNCHER, self.owned_job, a.sha, str(a.prompt.resolve()), model]
            result = self.run_owned(command, d / 'writer.stdout', d / 'writer.stderr', remaining,
                                    'ocdev-job-' + self.owned_job, 'unit', 18)
            if result.reason in ('unit-not-quiescent', 'teardown-failed'):
                self.collection_ok = False
                return result
            pull = run([ROOT_PULL, self.owned_job], self.collected_patch, d / 'pull.stderr', 8)
            (d / 'pull-exit.txt').write_text(str(pull.rc) + '\n')
            self.collection_ok = pull.rc == 0
            try:
                copy_regular(Path('/home/ocdev/out') / self.owned_job / 'status-after.txt',
                             self.collected_status, expected_uid=pwd.getpwnam('ocdev').pw_uid)
            except (OSError, ValueError) as exc:
                (d / 'status-error.txt').write_text(str(exc))
                self.collection_ok = False
            try:
                diagnostic = copy_regular(Path('/home/ocdev/out') / self.owned_job / 'job.log',
                                          None, expected_uid=pwd.getpwnam('ocdev').pw_uid,
                                          tail_bytes=1024 * 1024)
                self.write_diagnostics = diagnostic if isinstance(diagnostic, bytes) else b''
                excluded_file = d / f'excluded-{self._attempt_index:02d}.json'
                copy_regular(Path('/home/ocdev/out') / self.owned_job / 'excluded-handoff.json',
                             excluded_file, expected_uid=pwd.getpwnam('ocdev').pw_uid)
                self.last_excluded_handoff = json.loads(excluded_file.read_text())['excludedHandoffFiles']
            except (OSError, ValueError, KeyError):
                pass
            # Filter handoff files from ocdev-collected artifacts.
            self._filter_collected_files()
            return result
        if a.profile == 'mac':
            if not (model == 'opencode/big-pickle' or
                    re.fullmatch(r'opencode/[A-Za-z0-9._-]+-free', model)):
                raise ValueError('Mac writer requires a free Zen model')
            values = {'{prompt}': self.mac_prompt, '{sha}': a.sha,
                      '{model}': model, '{job}': a.job}
            command = [str(MAC_RUNNER)] + [values.get(s, s) for s in self.contract['argv']]
            result = run(command, d / 'writer.stdout', d / 'writer.stderr', remaining)
            if result.reason == 'teardown-failed':
                self.collection_ok = False
                return result
            for name in ('latest.patch', 'status-after.txt'):
                try:
                    copy_regular(MAC_RUNNER.parent / 'out' / name,
                                 self.collected_patch if name == 'latest.patch' else self.collected_status,
                                 expected_uid=os.getuid())
                except (OSError, ValueError) as exc:
                    (d / (name + '.error')).write_text(str(exc))
                    self.collection_ok = False
            # Filter handoff files from mac-collected artifacts.
            self._filter_collected_files()
            return result
        command = ['opencode', '--standalone', 'run', '--format', 'json', '--model', model,
                   a.prompt.read_text()]
        result = run(command, d / 'writer.stdout', d / 'writer.stderr', remaining, cwd=self.root, env=env)
        if result.reason == 'teardown-failed':
            self.collection_ok = False
            return result  # Snapshot forbidden while a descendant can still mutate.
        collection_end = time.monotonic() + 8
        self.collection_deadline = collection_end
        # A separate, initially absent index; preserve real index and all binary bytes.
        index_dir = Path(tempfile.mkdtemp(prefix='index-', dir=d))
        env['GIT_INDEX_FILE'] = str(index_dir / 'index')
        try:
            checked(['git', 'read-tree', 'HEAD'], d, f'read-tree-{self._attempt_index:02d}', cwd=self.root, env=env, deadline=collection_end)
            checked(['git', 'add', '-A', *HANDOFF_PATHSPECS], d, f'add-{self._attempt_index:02d}', cwd=self.root, env=env, deadline=collection_end)
            patch = checked(['git', 'diff', '--cached', '--binary', 'HEAD', *HANDOFF_PATHSPECS],
                            d, f'diff-{self._attempt_index:02d}', cwd=self.root, env=env, deadline=collection_end)
            _atomic_write_bytes(self.collected_patch, patch)
            status = checked(['git', 'status', '--porcelain=v1', '--untracked-files=all', *HANDOFF_PATHSPECS],
                             d, f'status-{self._attempt_index:02d}', cwd=self.root, deadline=collection_end)
            status_bytes, excluded = filter_status_bytes(status)
            _atomic_write_bytes(self.collected_status, status_bytes)
            # Also record excluded handoff files from full status for metadata.
            full_status = checked(['git', 'status', '--porcelain=v1', '--untracked-files=all'], d,
                                  f'status-full-{self._attempt_index:02d}', cwd=self.root, deadline=collection_end)
            _, excluded_full = filter_status_bytes(full_status)
            self.last_excluded_handoff = excluded_full
        except ValueError as exc:
            (d / 'snapshot-error.txt').write_text(str(exc))
            self.collection_ok = False
        return result

    def _filter_collected_files(self):
        """Filter handoff files from already-collected patch/status artifacts."""
        d = self.directory
        excluded = list(self.last_excluded_handoff)
        for path, filt in ((self.collected_patch, filter_patch_bytes), (self.collected_status, filter_status_bytes)):
            if not path.is_file():
                continue
            try:
                data = path.read_bytes()
                filtered, ex = filt(data)
                if ex:
                    path.write_bytes(filtered)
                    excluded.extend(ex)
            except OSError:
                self.collection_ok = False
        # dedupe
        seen = set()
        deduped = []
        for item in excluded:
            if item not in seen:
                seen.add(item)
                deduped.append(item)
        self.last_excluded_handoff = deduped
