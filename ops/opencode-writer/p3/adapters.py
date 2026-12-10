"""Environment boundaries and post-stop artifact collection."""
import json
import os
import pwd
import re
import shutil
import stat
import subprocess
import tempfile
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


def copy_regular(source, target, *, expected_uid):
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
        target.write_bytes(stream.read())


def checked(command, directory, label, *, cwd=None, env=None):
    result = run(command, directory / (label + '.stdout'), directory / (label + '.stderr'),
                 8, cwd=cwd, env=env)
    if result.rc:
        raise ValueError(f'{label} failed: {result.rc}')
    return (directory / (label + '.stdout')).read_bytes()


def valid_patch(patch, directory):
    if not patch.is_file() or not patch.stat().st_size:
        return False
    try:
        checked(['git', 'apply', '--numstat', '--binary', str(patch)], directory, 'patch-check')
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


def _move_untracked_outside(root, quarantine, excluded_basenames):
    """Move untracked attempt files outside clone, preserving handoff files."""
    root = Path(root)
    quarantine = Path(quarantine)
    quarantine.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(['git', 'ls-files', '--others', '--exclude-standard', '-z'],
                            cwd=root, capture_output=True, check=False)
    if result.returncode != 0:
        return False
    for raw in result.stdout.split(b'\0'):
        if not raw:
            continue
        rel = os.fsdecode(raw)
        if Path(rel).name in excluded_basenames:
            continue
        source = root / rel
        if not source.exists() and not source.is_symlink():
            continue
        target = quarantine / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(source), str(target))
    # Clean up now-empty dirs left by moves (but never remove root).
    for dirpath, dirnames, filenames in os.walk(root, topdown=False):
        p = Path(dirpath)
        if p == root:
            continue
        if p == root / '.git' or (root / '.git') in p.parents:
            continue
        try:
            p.rmdir()
        except OSError:
            pass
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
        if not self._box_base:
            return False
        d = self.directory
        try:
            preserve = d / f'preserved-handoff-{self._attempt_index:02d}'
            self._preserve_handoff_files(preserve)
            # Restore tracked/staged changes exactly.
            checked(['git', 'reset', '--hard', self._box_base], d, f'reset-{self._attempt_index:02d}', cwd=self.root)
            # Move untracked non-handoff files outside clone.
            quarantine = d / f'quarantine-{self._attempt_index:02d}'
            ok = _move_untracked_outside(self.root, quarantine, {'WRITER-RESULT.json', 'WRITER-REQUEST.json'})
            if not ok:
                return False
            # Restore preserved handoff files (tracked or untracked) exactly as they were.
            self._restore_handoff_files(preserve)
            # Verify tree is clean except allowed handoff files.
            status = checked(['git', 'status', '--porcelain=v1', '--untracked-files=all'],
                             d, f'post-reset-status-{self._attempt_index:02d}', cwd=self.root)
            filtered, _ = filter_status_bytes(status)
            if filtered.strip():
                (d / f'reset-verify-{self._attempt_index:02d}.txt').write_text(filtered.decode('utf-8', errors='replace'))
                return False
            return True
        except ValueError as exc:
            (d / f'reset-error-{self._attempt_index:02d}.txt').write_text(str(exc))
            return False

    def _preserve_handoff_files(self, preserve_dir):
        root = Path(self.root)
        preserve_dir = Path(preserve_dir)
        manifest = []
        # Find both tracked and untracked handoff files.
        names = {'WRITER-RESULT.json', 'WRITER-REQUEST.json'}
        seen = set()
        for name in names:
            # Use git ls-files to find tracked matches anywhere.
            for cmd in (['git', 'ls-files', '-z', '--', f'**/{name}', name],
                        ['git', 'ls-files', '--others', '--exclude-standard', '-z', '--', f'**/{name}', name]):
                result = subprocess.run(cmd, cwd=root, capture_output=True, check=False)
                if result.returncode != 0:
                    continue
                for raw in result.stdout.split(b'\0'):
                    if not raw:
                        continue
                    rel = os.fsdecode(raw)
                    if rel in seen:
                        continue
                    src = root / rel
                    if not src.is_file() or src.is_symlink():
                        continue
                    seen.add(rel)
                    dest = preserve_dir / rel
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, dest)
                    manifest.append(rel)
        (preserve_dir).mkdir(parents=True, exist_ok=True)
        (preserve_dir / 'manifest.json').write_text(json.dumps(manifest))

    def _restore_handoff_files(self, preserve_dir):
        preserve_dir = Path(preserve_dir)
        manifest_path = preserve_dir / 'manifest.json'
        if not manifest_path.is_file():
            return
        manifest = json.loads(manifest_path.read_text())
        for rel in manifest:
            src = preserve_dir / rel
            dest = Path(self.root) / rel
            if not src.is_file():
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)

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
        self.last_excluded_handoff = []
        self._attempt_index += 1
        result = self._write(model, remaining)
        # _write sets collection_ok and may have written latest.patch/status-after.txt;
        # we now save attempt-specific copies from the collected bytes.
        try:
            patch_bytes = (self.directory / 'latest.patch').read_bytes() if (self.directory / 'latest.patch').is_file() else b''
        except OSError:
            patch_bytes = b''
        try:
            status_bytes = (self.directory / 'status-after.txt').read_bytes() if (self.directory / 'status-after.txt').is_file() else b''
        except OSError:
            status_bytes = b''
        try:
            patch_bytes, status_bytes = self._save_patch_and_status(patch_bytes, status_bytes, patch_path, status_path)
        except (OSError, ValueError) as exc:
            (self.directory / f'preserve-error-{self._attempt_index:02d}.txt').write_text(str(exc))
            self.collection_ok = False
        # Preserve latest.patch as the current best candidate for inspection; cli will publish final.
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
            pull = run([ROOT_PULL, self.owned_job], d / 'latest.patch', d / 'pull.stderr', 8)
            (d / 'pull-exit.txt').write_text(str(pull.rc) + '\n')
            self.collection_ok = pull.rc == 0
            try:
                copy_regular(Path('/home/ocdev/out') / self.owned_job / 'status-after.txt',
                             d / 'status-after.txt', expected_uid=pwd.getpwnam('ocdev').pw_uid)
            except (OSError, ValueError) as exc:
                (d / 'status-error.txt').write_text(str(exc))
                self.collection_ok = False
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
                    copy_regular(MAC_RUNNER.parent / 'out' / name, d / name, expected_uid=os.getuid())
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
            return result  # Snapshot forbidden while a descendant can still mutate.
        # A separate, initially absent index; preserve real index and all binary bytes.
        index_dir = Path(tempfile.mkdtemp(prefix='index-', dir=d))
        env['GIT_INDEX_FILE'] = str(index_dir / 'index')
        try:
            checked(['git', 'read-tree', 'HEAD'], d, f'read-tree-{self._attempt_index:02d}', cwd=self.root, env=env)
            checked(['git', 'add', '-A', *HANDOFF_PATHSPECS], d, f'add-{self._attempt_index:02d}', cwd=self.root, env=env)
            patch = checked(['git', 'diff', '--cached', '--binary', 'HEAD', *HANDOFF_PATHSPECS],
                            d, f'diff-{self._attempt_index:02d}', cwd=self.root, env=env)
            (d / 'latest.patch').write_bytes(patch)
            status = checked(['git', 'status', '--porcelain=v1', '--untracked-files=all', *HANDOFF_PATHSPECS],
                             d, f'status-{self._attempt_index:02d}', cwd=self.root)
            status_bytes, excluded = filter_status_bytes(status)
            (d / 'status-after.txt').write_bytes(status_bytes)
            # Also record excluded handoff files from full status for metadata.
            full_status = checked(['git', 'status', '--porcelain=v1', '--untracked-files=all'], d,
                                  f'status-full-{self._attempt_index:02d}', cwd=self.root)
            _, excluded_full = filter_status_bytes(full_status)
            self.last_excluded_handoff = excluded_full
        except ValueError as exc:
            (d / 'snapshot-error.txt').write_text(str(exc))
            self.collection_ok = False
        return result

    def _filter_collected_files(self):
        """Filter handoff files from already-collected patch/status artifacts."""
        d = self.directory
        excluded = []
        for name, filt in (('latest.patch', filter_patch_bytes), ('status-after.txt', filter_status_bytes)):
            path = d / name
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
