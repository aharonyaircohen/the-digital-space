"""Fixture-only tests for the KOD-96 disk-cleanup module (rules E/F/G).

Nothing here touches live /srv paths: every root, lock, log and process table is
a disposable directory under TMPDIR. Git "GitHub" fetches go to a local bare
repository (fake transport); no network, no live cleanup, no protected paths.
"""

import ast
import contextlib
import datetime
import fcntl
import importlib.machinery
import importlib.util
import io
import os
import pathlib
import shutil
import stat
import subprocess
import sys
import tempfile
import textwrap
import types
import unittest
from unittest import mock
import uuid
import zoneinfo

HERE = pathlib.Path(__file__).resolve().parent
SCRIPT = HERE / 'disk-cleanup'
LOADER = importlib.machinery.SourceFileLoader('disk_cleanup_under_test', str(SCRIPT))
SPEC = importlib.util.spec_from_loader(LOADER.name, LOADER)
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)

NOW = datetime.datetime(2026, 12, 11, 5, 0, tzinfo=zoneinfo.ZoneInfo('Asia/Jerusalem'))
WINDOW_NOW = datetime.datetime(2026, 12, 11, 3, 35, tzinfo=zoneinfo.ZoneInfo('Asia/Jerusalem'))
GIT_IDENTITY = dict(GIT_AUTHOR_NAME='KOD96 Fixture',
                    GIT_AUTHOR_EMAIL='fixture@example.test',
                    GIT_COMMITTER_NAME='KOD96 Fixture',
                    GIT_COMMITTER_EMAIL='fixture@example.test',
                    GIT_TERMINAL_PROMPT='0')

# Runs in a child process so a soft RLIMIT_NOFILE of 64 applies only there.
# It loads the module under test, uses a fixture Config (never production) and
# reports descriptor ownership measured around os.open/os.close.
CHILD_SCRIPT = textwrap.dedent(r'''
    import datetime
    import importlib.machinery
    import importlib.util
    import os
    import resource
    import sys
    import zoneinfo

    script, root, mode = sys.argv[1], sys.argv[2], sys.argv[3]
    loader = importlib.machinery.SourceFileLoader('disk_cleanup_child', script)
    spec = importlib.util.spec_from_loader(loader.name, loader)
    M = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(M)

    NOW = datetime.datetime(2026, 12, 11, 5, 0, tzinfo=zoneinfo.ZoneInfo('Asia/Jerusalem'))
    M.jerusalem_now = lambda: NOW

    _soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
    resource.setrlimit(resource.RLIMIT_NOFILE, (min(64, hard), hard))

    class NoRunner:
        def run(self, *args, **kwargs):
            raise AssertionError('child fixture must not run commands')

    cfg = M.Config(
        projects_root=root, protect_file=root + '/protect', tmp_root=root,
        npm_cache=root, pip_cache=root, uv_cache=root, apt_cache=root, apt_locks=(),
        packaging_lock=root + '/packaging.lock', overlap_lock=root + '/overlap.lock',
        log_path=root + '/log', backup_service='fixture.service', scratch=root,
        proc_root=root + '/proc', runner=NoRunner(), now=NOW, apply=True)

    opened = 0
    peak = 0
    real_open = os.open
    real_close = os.close

    def track_open(*args, **kwargs):
        global opened, peak
        fd = real_open(*args, **kwargs)
        opened += 1
        peak = max(peak, opened)
        return fd

    def track_close(fd):
        global opened
        real_close(fd)
        opened -= 1

    os.open = track_open
    os.close = track_close
    baseline = len(os.listdir('/proc/self/fd'))

    def report(**values):
        values.update(baseline=baseline, after=len(os.listdir('/proc/self/fd')),
                      opened=opened, peak=peak)
        print(' '.join(key + '=' + str(value) for key, value in sorted(values.items())))

    entry = root + '/entry'
    if mode == 'wide':
        entries = M.stat_tree(entry, cfg)
        M.delete_tree(cfg, entries)
        assert not os.path.exists(entry), 'fixture tree survived deletion'
        assert os.path.exists(root + '/outside-sentinel'), 'outside sentinel was touched'
        report(count=len(entries))
    elif mode == 'deep':
        first = M.stat_tree(entry, cfg)
        second = M.stat_tree(entry, cfg)
        assert first == second, 'snapshot changed between reads'
        assert os.path.isdir(entry), 'deep fixture was modified'
        report(count=len(first))
    elif mode == 'fstat-error':
        entries = M.stat_tree(entry, cfg)
        real_fstat = os.fstat
        calls = [0]

        def failing_fstat(fd):
            calls[0] += 1
            if calls[0] == 6:
                raise OSError('injected fstat failure')
            return real_fstat(fd)

        os.fstat = failing_fstat
        try:
            M.delete_tree(cfg, entries)
        except OSError:
            pass
        else:
            raise AssertionError('injected failure was not raised')
        finally:
            os.fstat = real_fstat
        assert os.path.exists(entry), 'failed validation still deleted data'
        error_after, error_opened, error_peak = len(os.listdir('/proc/self/fd')), opened, peak
        # A following success path must start and end at the same baseline.
        entries = M.stat_tree(entry, cfg)
        M.delete_tree(cfg, entries)
        report(count=len(entries), error_after=error_after,
               error_opened=error_opened, error_peak=error_peak)
    else:
        raise AssertionError('unknown child mode: ' + mode)
''')


def result(rc, out=b'', err=b''):
    return types.SimpleNamespace(returncode=rc, stdout=out, stderr=err)


class FakeRunner:
    """Real git/subprocess for read-only checks; canned guards and fake GitHub."""

    def __init__(self, remote=None, service_rc=3, lsof_rc=1, fuser_rc=1,
                 fetch_fail=False, docker_rc=0, apt_rc=0):
        self.remote = remote
        self.service_rc = service_rc
        self.lsof_rc = lsof_rc
        self.fuser_rc = fuser_rc
        self.fetch_fail = fetch_fail
        self.docker_rc = docker_rc
        self.apt_rc = apt_rc
        self.calls = []
        self.docker_root = None

    def run(self, argv, *, check=False, env=None, timeout=60):
        args = [str(a) for a in argv]
        self.calls.append(args)
        if args[0] == 'systemctl' and 'is-active' in args:
            return result(self.service_rc)
        if args[0] == 'lsof':
            return result(self.lsof_rc)
        if args[0] == 'fuser':
            return result(self.fuser_rc)
        if args[0] == 'df':
            return result(0, out=b'Filesystem Avail\nfixture-fs 1000\n')
        if args[:2] == ['docker', 'info']:
            return result(0, out=str(self.docker_root).encode() + b'\n')
        if args[0] == 'apt-get':
            return result(self.apt_rc)
        if args[0] == 'docker' and 'prune' in args:
            return result(self.docker_rc)
        if args[0] == 'git' and 'fetch' in args:
            if self.fetch_fail:
                return result(128, err=b'offline fixture')
            args = [str(self.remote) if a.startswith('https://github.com/') else a
                    for a in args]
            # The module deliberately clears ambient Git config for fetches;
            # re-enable the file transport here only for the local fake remote.
            env = dict(env or {}, GIT_CONFIG_COUNT='1',
                       GIT_CONFIG_KEY_0='protocol.file.allow',
                       GIT_CONFIG_VALUE_0='always')
        return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              env=env or dict(os.environ, **GIT_IDENTITY), timeout=timeout)

    def count(self, *tokens):
        return sum(1 for call in self.calls if all(t in call for t in tokens))


class CleanupFixture(unittest.TestCase):
    def setUp(self):
        # Config.now fixes planning time; apply-time safety checks independently
        # read jerusalem_now. Keep both clocks on the fixture timeline so host
        # backup hours cannot change outcomes. Race tests override this patch
        # locally to retain coverage of entering the real backup window.
        clock_patch = mock.patch.object(M, 'jerusalem_now', return_value=NOW)
        clock_patch.start()
        self.addCleanup(clock_patch.stop)
        # Sandbox git config blocks the file transport; enable it only for the
        # disposable fixture repos so the fake GitHub remote can be fetched.
        env_patch = mock.patch.dict(os.environ, {
            'GIT_CONFIG_COUNT': '1',
            'GIT_CONFIG_KEY_0': 'protocol.file.allow',
            'GIT_CONFIG_VALUE_0': 'always',
            'GIT_TERMINAL_PROMPT': '0',
        })
        env_patch.start()
        self.addCleanup(env_patch.stop)
        root = os.environ.get('TMPDIR') or tempfile.gettempdir()
        self.tmp = pathlib.Path(tempfile.mkdtemp(prefix='kod96-disk-cleanup-', dir=root))
        self.projects = self.tmp / 'projects'
        self.tmpdir = self.tmp / 'tmp'
        self.npm = self.tmp / 'npm'
        self.pip = self.tmp / 'pip'
        self.uv = self.tmp / 'uv'
        self.apt = self.tmp / 'apt'
        self.scratch = self.tmp / 'scratch'
        self.proc = self.tmp / 'proc'
        for path in (self.projects, self.tmpdir, self.npm, self.pip, self.uv,
                     self.apt, self.scratch, self.proc):
            path.mkdir(parents=True)
        self.apt_locks = (self.tmp / 'dpkg.lock', self.tmp / 'dpkg-frontend.lock')
        for lock in self.apt_locks:
            lock.write_bytes(b'')
        self.packaging_lock = self.tmp / 'packaging.lock'
        self.overlap_lock = self.tmp / 'overlap.lock'
        for lock in (self.packaging_lock, self.overlap_lock):
            fd = os.open(lock, os.O_CREAT | os.O_WRONLY, 0o600)
            os.close(fd)
        self.log = self.tmp / 'disk-cleanup.log'
        self.protect = self.tmp / 'cleanup-protect.txt'
        self.protect.write_text('# fixture\nkod-n0\n')
        # The sandbox has a global core.hooksPath that blocks commits. Fixture
        # repositories use an empty hooks dir passed on the command line only,
        # so no unsafe config is persisted into the repo being inspected.
        self.hooks = self.tmp / 'empty-hooks'
        self.hooks.mkdir()
        self.remote_counter = 0

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def config(self, apply=False, runner=None, now=NOW, proc_root=None,
               lstat=None, lock_uid=None):
        runner = runner or FakeRunner()
        if isinstance(runner, FakeRunner) and runner.docker_root is None:
            runner.docker_root = self.tmp
        return M.Config(projects_root=self.projects, protect_file=self.protect,
                        tmp_root=self.tmpdir, npm_cache=self.npm, pip_cache=self.pip,
                        uv_cache=self.uv, apt_cache=self.apt, apt_locks=self.apt_locks,
                        packaging_lock=self.packaging_lock, overlap_lock=self.overlap_lock,
                        log_path=self.log, backup_service='vps-full-backup.service',
                        scratch=self.scratch, proc_root=proc_root or self.proc,
                        runner=runner, now=now, apply=apply,
                        lock_uid=os.geteuid() if lock_uid is None else lock_uid,
                        lstat=lstat or os.lstat)

    def git(self, path, *args):
        proc = subprocess.run(['git', '-c', 'core.hooksPath=' + str(self.hooks),
                               '-C', str(path), *args], stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE,
                              env=dict(os.environ, **GIT_IDENTITY), timeout=60)
        if proc.returncode:
            raise AssertionError('git ' + ' '.join(args) + ': ' + proc.stderr.decode())
        return proc

    def bare_repo(self, name):
        self.remote_counter += 1
        bare = self.tmp / 'remotes' / (name + '-' + uuid.uuid4().hex[:6] + '.git')
        bare.parent.mkdir(exist_ok=True)
        subprocess.run(['git', 'init', '--bare', '-q', str(bare)], check=True,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                       env=dict(os.environ, **GIT_IDENTITY))
        return bare

    def make_repo(self, path, push=True, url='https://github.com/example/alpha.git',
                  extra_commit=False):
        path = pathlib.Path(path)
        path.mkdir(parents=True, exist_ok=True)
        self.git(path, 'init', '-q', '-b', 'main')
        self.git(path, 'config', 'user.email', 'fixture@example.test')
        self.git(path, 'config', 'user.name', 'KOD96 Fixture')
        (path / 'README.md').write_text('fixture content\n')
        self.git(path, 'add', 'README.md')
        self.git(path, 'commit', '-q', '-m', 'fixture init')
        bare = self.bare_repo(path.name)
        # Push to a LOCAL bare repo (fake GitHub transport), then point origin
        # at a GitHub HTTPS URL so the module validates/uses that URL itself.
        self.git(path, 'remote', 'add', 'origin', str(bare))
        self.git(path, 'push', '-q', '-u', 'origin', 'main')
        self.git(path, 'remote', 'set-url', 'origin', url)
        if extra_commit:
            (path / 'README.md').write_text('newer fixture content\n')
            self.git(path, 'commit', '-q', '-am', 'newer')
            self.git(path, 'push', '-q', str(bare), 'main')
        if not push:
            # A local-only commit that no GitHub fetch can ever confirm.
            (path / 'unpushed.txt').write_text('unpushed\n')
            self.git(path, 'add', 'unpushed.txt')
            self.git(path, 'commit', '-q', '-m', 'local only')
        return bare

    def set_age(self, path, seconds):
        # Anchor to the fixed test clock, not the host clock, so 'now - mtime'
        # is deterministic and the sandbox's real time cannot flip a boundary.
        when = NOW.timestamp() - seconds
        targets = [path]
        if path.is_dir():
            for directory, dirs, files in os.walk(path, followlinks=False):
                targets.extend(pathlib.Path(directory) / n for n in dirs + files)
        for target in targets:
            try:
                os.utime(target, (when, when), follow_symlinks=False)
            except (OSError, NotImplementedError):
                pass

    def make_work(self, name='kod-alpha-work', nested=False, **kwargs):
        folder = self.projects / name
        repo = folder / 'inner' if nested else folder
        bare = self.make_repo(repo, **kwargs)
        self.set_age(folder, 4 * 24 * 3600)
        return folder, bare

    def fake_process_holder(self, pid, target, kind='cwd'):
        entry = self.proc / str(pid)
        (entry / 'fd').mkdir(parents=True)
        if kind == 'cwd':
            (entry / 'cwd').symlink_to(target, target_is_directory=target.is_dir())
            (entry / 'maps').write_text('')
        elif kind == 'fd':
            (entry / 'cwd').symlink_to(self.tmp, target_is_directory=True)
            (entry / 'fd' / '9').symlink_to(target)
            (entry / 'maps').write_text('')
        else:
            (entry / 'cwd').symlink_to(self.tmp, target_is_directory=True)
            (entry / 'maps').write_text('7f000000-7f001000 r--s 00000000 00:01 12 ' + str(target) + '\n')
        return entry

    def run_main(self, cfg):
        # run_cleanup() is the injected-config pipeline behind main(); no live
        # path is ever inspected and all global guards are exercised.
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            status, decisions = M.run_cleanup(cfg)
        self.assertEqual(status, 'done', status)
        return decisions, out.getvalue()

    def rule_decisions(self, decisions, rule):
        return [d for d in decisions if d.rule == rule]


class LogSchemaTests(unittest.TestCase):
    def test_line_matches_backup_helper_byte_for_byte(self):
        tree = ast.parse((HERE.parent / 'vps-backup-workflow' / 'backup.py').read_text())
        wanted = {'jerusalem_now', 'cleanup_log_line'}
        nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in wanted]
        ns = {'datetime': datetime, 'zoneinfo': zoneinfo}
        exec(compile(ast.Module(body=nodes, type_ignores=[]), 'backup-log', 'exec'), ns)
        ns['jerusalem_now'] = lambda: NOW
        for rule, path, size, reason, dry in (
                ('E', '/srv/codex/projects/kod-a-work', 4096, 'idle work', False),
                ('F', '/tmp/kod113-old', None, 'idle cache', True)):
            expected = ns['cleanup_log_line'](rule, path, size, reason, dry)
            actual = M.cleanup_log_line(rule, path, size, reason, dry, now=NOW)
            self.assertEqual(actual, expected)
        self.assertIn('DRYRUN', M.cleanup_log_line('E', 'p', 1, 'r', True, now=NOW))

    def test_jerusalem_window_boundaries(self):
        for hour, minute, blocked in ((3, 29, False), (3, 30, True), (4, 44, True),
                                      (4, 45, False), (5, 0, False), (2, 20, False)):
            now = datetime.datetime(2026, 12, 11, hour, minute,
                                    tzinfo=zoneinfo.ZoneInfo('Asia/Jerusalem'))
            self.assertEqual(M.in_window(now), blocked, (hour, minute))

    def test_protect_file_parsing(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / 'protect'
            path.write_text('# comment\n\nkod-n0\n/srv/codex/projects/keep-me\n')
            names, paths = M.read_protect(path)
            self.assertEqual(names, {'kod-n0'})
            self.assertEqual(paths, {'/srv/codex/projects/keep-me'})
            self.assertTrue(M.is_protected('k2-dump', pathlib.Path('/x/k2-dump'), (set(), set())))
            self.assertTrue(M.is_protected('the-digital-space', pathlib.Path('/x/the-digital-space'), (set(), set())))
            self.assertTrue(M.is_protected('job-out', pathlib.Path('/x/job-out'), (set(), set())))
            self.assertTrue(M.is_protected('kod-n0', pathlib.Path('/x/kod-n0'), (names, paths)))

    def test_github_url_validation(self):
        for url in ('https://github.com/acme/repo.git', 'https://github.com/acme/repo'):
            self.assertTrue(M.valid_github_url(url))
        for url in ('git@github.com:acme/repo.git', 'http://github.com/acme/repo',
                    'https://evil.example/acme/repo', 'https://user@github.com/acme/repo',
                    'https://github.com/../repo'):
            self.assertFalse(M.valid_github_url(url))


class RuleETests(CleanupFixture):
    def decision_for(self, folder, cfg, protect=None):
        protect = protect or M.read_protect(cfg.protect_file)
        return M.inspect_work(cfg, pathlib.Path(folder), protect)

    def test_clean_idle_work_folder_is_deleted_on_apply(self):
        folder, bare = self.make_work()
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        decisions, _out = self.run_main(cfg)
        self.assertEqual([d.rule for d in self.rule_decisions(decisions, 'E')], ['E'])
        self.assertFalse(folder.exists())
        self.assertTrue(bare.exists(), 'the remote copy must remain untouched')
        self.assertIn('every local branch matches a fetched remote branch', self.log.read_text())
        self.assertNotIn('DRYRUN', self.log.read_text())

    def test_default_dry_run_prints_line_and_never_deletes(self):
        folder, bare = self.make_work()
        cfg = self.config(runner=FakeRunner(remote=bare))
        decisions, out = self.run_main(cfg)
        self.assertEqual(len(self.rule_decisions(decisions, 'E')), 1)
        self.assertTrue(folder.exists())
        self.assertIn('DRYRUN E ' + str(folder), out)
        self.assertIn('DRYRUN E ' + str(folder), self.log.read_text())

    def test_protected_names_and_list_entries_skipped(self):
        for name in ('k2-dumps', 'K2-work', 'the-digital-space', 'job-out', 'kod-n0'):
            folder, bare = self.make_work(name=name)
            cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
            self.assertIsNone(self.decision_for(folder, cfg))
        self.assertEqual(M.collect_e(self.config()), [])

    def test_nested_repo_is_enumerated_and_clean_folder_deleted(self):
        folder, bare = self.make_work(nested=True)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        decisions, _ = self.run_main(cfg)
        self.assertEqual([d.rule for d in self.rule_decisions(decisions, 'E')], ['E'])
        self.assertFalse(folder.exists())

    def test_dirty_nested_repo_blocks(self):
        folder, bare = self.make_work(nested=True)
        (folder / 'inner' / 'README.md').write_text('dirty\n')
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))
        self.run_main(cfg)
        self.assertTrue(folder.exists())

    def test_ignored_file_blocks_cleanup_and_reason_is_logged(self):
        folder, bare = self.make_work()
        repo = folder
        (repo / '.gitignore').write_text('scratch.txt\n')
        self.git(repo, 'add', '.gitignore')
        self.git(repo, 'commit', '-q', '-m', 'ignore rule')
        self.git(repo, 'push', '-q', str(bare), 'main')
        (repo / 'scratch.txt').write_text('old ignored data\n')
        # Age everything: the ignored data must be blocked by policy, not by
        # its recent mtime.
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        decisions, _out = self.run_main(cfg)
        self.assertEqual(self.rule_decisions(decisions, 'E'), [])
        self.assertTrue(folder.exists())
        self.assertTrue((repo / 'scratch.txt').exists())
        self.assertIn('ignored', self.log.read_text())

    def test_ignored_directory_blocks_cleanup(self):
        folder, bare = self.make_work()
        (folder / '.gitignore').write_text('cache-dir/\n')
        self.git(folder, 'add', '.gitignore')
        self.git(folder, 'commit', '-q', '-m', 'ignore directory')
        self.git(folder, 'push', '-q', str(bare), 'main')
        ignored = folder / 'cache-dir'
        ignored.mkdir()
        (ignored / 'blob').write_text('ignored')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        decisions, _out = self.run_main(cfg)
        self.assertEqual(self.rule_decisions(decisions, 'E'), [])
        self.assertTrue((ignored / 'blob').exists())

    def test_ignored_content_in_nested_repo_blocks(self):
        folder, bare = self.make_work(nested=True)
        repo = folder / 'inner'
        (repo / '.gitignore').write_text('scratch/\n')
        self.git(repo, 'add', '.gitignore')
        self.git(repo, 'commit', '-q', '-m', 'nested ignore')
        self.git(repo, 'push', '-q', str(bare), 'main')
        (repo / 'scratch').mkdir()
        (repo / 'scratch' / 'blob').write_text('ignored nested')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        decisions, _out = self.run_main(cfg)
        self.assertEqual(self.rule_decisions(decisions, 'E'), [])
        self.assertTrue((repo / 'scratch' / 'blob').exists())

    def test_ignored_content_introduced_before_deletion_is_refused(self):
        folder, bare = self.make_work()
        (folder / '.gitignore').write_text('late.txt\n')
        self.git(folder, 'add', '.gitignore')
        self.git(folder, 'commit', '-q', '-m', 'ignore late')
        self.git(folder, 'push', '-q', str(bare), 'main')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        decision = self.decision_for(folder, cfg)
        self.assertIsNotNone(decision)
        (folder / 'late.txt').write_text('appeared late')
        with self.assertRaises(M.Unsafe):
            M.revalidate(cfg, decision)
        self.assertTrue((folder / 'late.txt').exists())

    def test_untracked_file_blocks_cleanup(self):
        folder, bare = self.make_work()
        (folder / 'untracked.txt').write_text('not ignored')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        decisions, _out = self.run_main(cfg)
        self.assertEqual(self.rule_decisions(decisions, 'E'), [])
        self.assertTrue((folder / 'untracked.txt').exists())

    def test_recent_activity_blocks_at_two_days(self):
        folder, bare = self.make_work()
        self.set_age(folder / 'README.md', 2 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))

    def test_unpushed_commit_blocks_even_with_origin_tracking_ref(self):
        folder, bare = self.make_work(push=False)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))
        self.assertTrue(folder.exists())

    def test_local_branch_at_remote_main_tip_is_not_pushed(self):
        folder, bare = self.make_work()
        # Same commit as remote main, but this branch name exists nowhere.
        self.git(folder, 'checkout', '-q', '-b', 'local-only')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))
        self.run_main(cfg)
        self.assertTrue(folder.exists())

    def test_same_name_branch_behind_remote_is_not_pushed(self):
        folder, bare = self.make_work()
        (folder / 'README.md').write_text('ahead\n')
        self.git(folder, 'commit', '-q', '-am', 'ahead')
        self.git(folder, 'push', '-q', str(bare), 'main')
        self.git(folder, 'reset', '-q', '--hard', 'HEAD~1')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))
        self.run_main(cfg)
        self.assertTrue(folder.exists())

    def test_same_sha_under_different_remote_branch_name_is_not_pushed(self):
        folder, bare = self.make_work()
        self.git(folder, 'checkout', '-q', '-b', 'topic')
        (folder / 'topic.txt').write_text('topic\n')
        self.git(folder, 'add', 'topic.txt')
        self.git(folder, 'commit', '-q', '-m', 'topic')
        self.git(folder, 'push', '-q', str(bare), 'topic:other')
        self.git(folder, 'checkout', '-q', 'main')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))

    def test_slash_named_branch_exact_match_is_pushed(self):
        folder, bare = self.make_work()
        self.git(folder, 'checkout', '-q', '-b', 'feature/topic')
        (folder / 'feature.txt').write_text('feature\n')
        self.git(folder, 'add', 'feature.txt')
        self.git(folder, 'commit', '-q', '-m', 'feature')
        self.git(folder, 'push', '-q', str(bare), 'feature/topic')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNotNone(self.decision_for(folder, cfg))

    def test_detached_unpublished_head_blocks_even_when_branches_match(self):
        folder, bare = self.make_work()
        self.git(folder, 'checkout', '-q', '-b', 'scratch')
        (folder / 'README.md').write_text('unpublished detached\n')
        self.git(folder, 'commit', '-q', '-am', 'detached local only')
        detached = self.git(folder, 'rev-parse', 'HEAD').stdout.decode().strip()
        self.git(folder, 'checkout', '-q', '--detach', detached)
        self.git(folder, 'branch', '-q', '-D', 'scratch')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))

    def test_detached_published_head_is_allowed(self):
        folder, bare = self.make_work()
        self.git(folder, 'checkout', '-q', '--detach', 'main')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNotNone(self.decision_for(folder, cfg))

    def test_failed_fetch_fails_closed(self):
        folder, bare = self.make_work()
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare, fetch_fail=True))
        with self.assertRaises(M.Unsafe):
            self.decision_for(folder, cfg)

    def test_stale_or_local_refs_are_not_fetched_evidence(self):
        folder, bare = self.make_work()
        # Local tracking ref claims a commit that the bare remote never had.
        self.git(folder, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNotNone(self.decision_for(folder, cfg))  # real fetch wins

    def test_stash_blocks(self):
        folder, bare = self.make_work()
        (folder / 'README.md').write_text('stash me\n')
        self.git(folder, 'stash', '-q')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertEqual(M.collect_e(cfg), [])

    def test_submodule_blocks(self):
        folder, bare = self.make_work()
        (folder / '.gitmodules').write_text('[submodule "x"]\n\tpath = x\n\turl = https://github.com/a/b.git\n')
        self.git(folder, 'add', '.gitmodules')
        self.git(folder, 'commit', '-q', '-m', 'submodule config')
        self.git(folder, 'push', '-q', str(bare), 'main')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertEqual(M.collect_e(cfg), [])

    def test_external_linked_worktree_blocks(self):
        folder, bare = self.make_work()
        outside = self.tmp / 'outside-worktree'
        self.git(folder, 'worktree', 'add', '-q', str(outside), '-b', 'wtbranch')
        self.set_age(folder, 4 * 24 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertEqual(M.collect_e(cfg), [])

    def test_symlinked_git_directory_blocks(self):
        folder, bare = self.make_work()
        real = folder / '.git'
        moved = self.tmp / 'gitdir-moved'
        shutil.move(str(real), str(moved))
        real.symlink_to(moved, target_is_directory=True)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        self.assertIsNone(self.decision_for(folder, cfg))

    def test_process_holder_blocks_via_proc(self):
        folder, bare = self.make_work()
        for kind in ('cwd', 'fd', 'map'):
            with self.subTest(kind=kind):
                self.fake_process_holder(4300, folder, kind)
                cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
                self.assertIsNone(self.decision_for(folder, cfg))
                self.run_main(cfg)
                self.assertTrue(folder.exists())
                shutil.rmtree(self.proc / '4300')

    def test_inspection_error_fails_closed(self):
        folder, bare = self.make_work()
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare, lsof_rc=2))
        with self.assertRaises(M.Unsafe):
            M.process_uses(cfg, folder)
        self.run_main(cfg)
        self.assertTrue(folder.exists())

    def test_revalidation_race_blocks_deletion(self):
        folder, bare = self.make_work()
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        real = M.work_fingerprint

        def flaky(*args, **kwargs):
            fingerprint = real(*args, **kwargs)
            if getattr(flaky, 'calls', 0) == 2:
                return (fingerprint[0], fingerprint[1], fingerprint[2], False, 'raced')
            flaky.calls = getattr(flaky, 'calls', 0) + 1
            return fingerprint

        flaky.calls = 0
        with mock.patch.object(M, 'work_fingerprint', side_effect=flaky):
            with self.assertRaises(M.Unsafe):
                M.run_cleanup(cfg)  # top-level main() converts this to refusal rc
        self.assertTrue(folder.exists())
        self.assertIn('refused: work folder changed', self.log.read_text())

    def test_no_branch_deletion_or_arbitrary_commands(self):
        folder, bare = self.make_work()
        runner = FakeRunner(remote=bare)
        cfg = self.config(apply=True, runner=runner)
        self.run_main(cfg)
        self.assertFalse(folder.exists())
        for call in runner.calls:
            self.assertNotIn('branch', call)
            self.assertNotIn('-D', call)
            self.assertNotIn('push', call)


class RuleFTests(CleanupFixture):
    def test_idle_tmp_entry_deleted_but_recent_one_kept(self):
        old = self.tmpdir / 'kod113-old-job'
        old.mkdir()
        (old / 'blob').write_bytes(b'x' * 100)
        recent = self.tmpdir / 'kod113-recent-job'
        recent.mkdir()
        (recent / 'blob').write_bytes(b'y' * 100)
        self.set_age(old, 13 * 3600)
        cfg = self.config(apply=True)
        decisions, _ = self.run_main(cfg)
        paths = {d.path for d in decisions if d.rule == 'F'}
        self.assertIn(str(old), paths)
        self.assertNotIn(str(recent), paths)
        self.assertFalse(old.exists())
        self.assertTrue(recent.exists())
        self.assertTrue((self.tmpdir / 'not-a-job').exists() is False)

    def test_patterns_are_exact_and_limited(self):
        for name, expected in (('kod-x', True), ('tmp.123', True), ('node-compile-cache', True),
                               ('u2-abc', True), ('q2c-abc', True), ('kod113z', True),
                               ('other-job', False), ('the-digital-space', False)):
            self.assertEqual(M.tmp_pattern(name), expected, name)

    def test_symlink_is_unlinked_without_touching_target(self):
        target = self.tmpdir / 'keep-me'
        target.mkdir()
        (target / 'file').write_text('keep')
        link = self.tmpdir / 'kod-symlink'
        link.symlink_to(target, target_is_directory=True)
        self.set_age(link, 13 * 3600)
        cfg = self.config(apply=True)
        self.run_main(cfg)
        self.assertFalse(link.is_symlink())
        self.assertTrue((target / 'file').read_text() == 'keep')

    def test_recent_descendant_blocks_whole_entry(self):
        entry = self.tmpdir / 'kod-recent-descendant'
        entry.mkdir()
        deep = entry / 'a' / 'b'
        deep.mkdir(parents=True)
        (deep / 'file').write_text('fresh')
        self.set_age(entry, 13 * 3600)
        (deep / 'file').write_text('fresh')
        cfg = self.config(apply=True)
        self.run_main(cfg)
        self.assertTrue(entry.exists())

    def test_symlinked_descendant_is_not_traversed(self):
        entry = self.tmpdir / 'kod-link-inside'
        entry.mkdir()
        (entry / 'real').write_text('x')
        outside = self.tmp / 'outside-target'
        outside.mkdir()
        (entry / 'escape').symlink_to(outside, target_is_directory=True)
        self.set_age(entry, 13 * 3600)
        cfg = self.config(apply=True)
        self.run_main(cfg)
        self.assertFalse(entry.exists())
        self.assertTrue(outside.exists())

    def test_nested_mount_refused(self):
        entry = self.tmpdir / 'kod-with-mount'
        entry.mkdir()
        (entry / 'file').write_text('x')
        sub = entry / 'mounted'
        sub.mkdir()
        self.set_age(entry, 13 * 3600)
        other_dev = os.lstat(self.tmpdir).st_dev + 1000

        def lstat(path):
            if str(path).startswith(str(sub)):
                real = os.lstat(path)
                return types.SimpleNamespace(st_mode=real.st_mode, st_dev=other_dev,
                                              st_ino=real.st_ino, st_size=real.st_size,
                                              st_mtime_ns=real.st_mtime_ns)
            return os.lstat(path)

        cfg = self.config(apply=True, lstat=lstat)
        decisions = M.collect_f(cfg)
        self.assertNotIn(str(entry), {d.path for d in decisions})
        self.assertTrue(entry.exists())

    def test_process_holder_blocks_cache(self):
        entry = self.tmpdir / 'kod-held'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        self.fake_process_holder(4310, entry, 'fd')
        cfg = self.config(apply=True)
        self.run_main(cfg)
        self.assertTrue(entry.exists())

    def test_inspection_error_blocks_cache(self):
        entry = self.tmpdir / 'kod-unknown'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        cfg = self.config(apply=True, runner=FakeRunner(fuser_rc=2))
        with self.assertRaises(M.Unsafe):
            M.inspect_entry(cfg, entry)
        self.run_main(cfg)
        self.assertTrue(entry.exists())

    def test_apt_clean_only_when_idle_and_locks_free(self):
        (self.apt / 'archives.deb').write_bytes(b'deb')
        self.set_age(self.apt, 13 * 3600)
        runner = FakeRunner()
        cfg = self.config(apply=True, runner=runner)
        self.run_main(cfg)
        self.assertEqual(runner.count('apt-get', 'clean'), 1)
        # A held apt lock means we must not run apt-get clean.
        (self.apt / 'archives.deb').write_bytes(b'deb')
        self.set_age(self.apt, 13 * 3600)
        held = FakeRunner(lsof_rc=0)
        cfg_held = self.config(apply=True, runner=held)
        self.assertIsNone(M.inspect_apt(cfg_held))
        self.run_main(cfg_held)
        self.assertEqual(held.count('apt-get', 'clean'), 0)

    def test_docker_prune_scope_is_exact_and_apply_only(self):
        dry_runner = FakeRunner()
        dry = self.config(runner=dry_runner)
        decisions, out = self.run_main(dry)
        self.assertTrue(any(d.argv == M.DOCKER_PRUNE for d in decisions))
        self.assertEqual(dry_runner.count('prune'), 0)
        self.assertIn('DRYRUN F docker builder prune -f --filter until=12h', out)
        apply_runner = FakeRunner()
        self.run_main(self.config(apply=True, runner=apply_runner))
        self.assertEqual(apply_runner.count('prune'), 1)
        for call in apply_runner.calls:
            if call[:2] == ['docker', 'info']:
                self.assertEqual(call, ['docker', 'info', '--format', '{{.DockerRootDir}}'])
            elif call[0] == 'docker':
                self.assertEqual(call, list(M.DOCKER_PRUNE))
                self.assertNotIn('system', call)
                self.assertNotIn('volume', call)

    def test_npm_pip_uv_contents_but_not_their_directories(self):
        for base in (self.npm, self.pip, self.uv):
            child = base / 'old-content'
            child.mkdir()
            (child / 'blob').write_text('x')
            self.set_age(child, 13 * 3600)
        cfg = self.config(apply=True)
        self.run_main(cfg)
        for base in (self.npm, self.pip, self.uv):
            self.assertTrue(base.is_dir(), 'cache root itself must survive')
            self.assertFalse((base / 'old-content').exists())

    def test_no_destructive_commands_in_default_mode(self):
        entry = self.tmpdir / 'kod-default'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        runner = FakeRunner()
        cfg = self.config(runner=runner)
        self.run_main(cfg)
        self.assertTrue(entry.exists())
        for call in runner.calls:
            self.assertNotIn('apt-get', call)
            self.assertNotIn('prune', call)
            self.assertNotIn('rm', call)


class GuardTests(CleanupFixture):
    def test_service_active_or_unknown_refuses(self):
        folder, bare = self.make_work()
        for rc in (0, 4, 1):
            cfg = self.config(apply=True, runner=FakeRunner(remote=bare, service_rc=rc))
            with self.assertRaises(M.Unsafe):
                M.run_cleanup(cfg)
            self.assertTrue(folder.exists(), rc)

    def test_window_skips_all_actions(self):
        folder, bare = self.make_work()
        cfg = self.config(apply=True, now=WINDOW_NOW, runner=FakeRunner(remote=bare))
        self.assertTrue(M.in_window(cfg.now))
        status, decisions = M.run_cleanup(cfg)
        self.assertEqual(status, 'skip-window')
        self.assertEqual(decisions, [])
        self.assertTrue(folder.exists())

    def test_overlap_and_packaging_locks_are_nonblocking(self):
        folder, bare = self.make_work()
        for lock, expected in ((self.overlap_lock, 'skip-overlap'),
                               (self.packaging_lock, 'skip-packaging')):
            with lock.open('a') as handle:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
                self.assertIsNone(M.acquire_lock(cfg, lock, 'test'))
                self.assertEqual(M.run_cleanup(cfg)[0], expected)
                handle.close()
            self.assertTrue(folder.exists())

    def test_lock_root_ownership_enforced(self):
        cfg = self.config(lock_uid=os.geteuid() + 1)  # guaranteed different owner
        with self.assertRaisesRegex(M.Unsafe, 'root-owned'):
            M.acquire_lock(cfg, self.packaging_lock, 'packaging')

    def test_service_inactive_accepts_only_rc3(self):
        self.assertTrue(M.service_inactive(self.config(runner=FakeRunner(service_rc=3))))

    def test_protect_file_missing_still_keeps_name_rules(self):
        self.protect.unlink()
        folder, bare = self.make_work(name='k2-should-stay')
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        with self.assertRaises(M.Unsafe):
            self.decision_for_work(cfg, folder)

    def decision_for_work(self, cfg, folder):
        return M.inspect_work(cfg, pathlib.Path(folder), M.read_protect(cfg.protect_file))

    def test_log_file_is_appended(self):
        entry = self.tmpdir / 'kod-logged'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        cfg = self.config(apply=True)
        self.run_main(cfg)
        lines = self.log.read_text().splitlines()
        matching = [line for line in lines if 'F ' + str(entry) + ' size=' in line and ' BEGIN ' not in line]
        self.assertEqual(len(matching), 1)
        self.assertRegex(matching[0],
                         r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d F .* size=\d+ ')


class AdversarialTests(CleanupFixture):
    def test_filter_configuration_is_rejected_before_status_execution(self):
        folder, bare = self.make_work()
        marker = self.tmp / 'executed'
        self.git(folder, 'config', 'filter.fixture.clean', 'touch ' + str(marker) + '; cat')
        (folder / '.gitattributes').write_text('README.md filter=fixture\n')
        self.set_age(folder, 4 * 86400)
        cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
        with self.assertRaises(M.Unsafe):
            M.inspect_work(cfg, folder, M.read_protect(self.protect))
        self.assertFalse(marker.exists())
        self.assertTrue(folder.exists())

    def test_ambient_git_redirect_is_ignored(self):
        folder, bare = self.make_work()
        cfg = self.config(runner=FakeRunner(remote=bare))
        with mock.patch.dict(os.environ, {'GIT_DIR': str(self.tmp / 'absent'),
                                         'GIT_WORK_TREE': str(self.tmp),
                                         'GIT_CONFIG_COUNT': '1',
                                         'GIT_CONFIG_KEY_0': 'core.fsmonitor',
                                         'GIT_CONFIG_VALUE_0': 'false'}):
            decision = M.inspect_work(cfg, folder, M.read_protect(self.protect))
        self.assertIsNotNone(decision)
        self.assertTrue(folder.exists())

    def test_same_device_bind_mount_is_refused(self):
        entry = self.tmpdir / 'kod-mounted'
        entry.mkdir()
        mounted = entry / 'protected-bind'
        mounted.mkdir()
        (mounted / 'keep').write_text('keep')
        self.set_age(entry, 13 * 3600)
        with mock.patch.object(M, 'mount_paths', return_value={mounted}):
            self.assertNotIn(str(entry), {d.path for d in M.collect_f(self.config())})
        self.assertTrue((mounted / 'keep').exists())

    def test_symlinked_ancestor_is_refused(self):
        actual = self.tmp / 'actual'
        actual.mkdir()
        child = actual / 'old'
        child.write_text('keep')
        self.set_age(child, 13 * 3600)
        link = self.tmp / 'link'
        link.symlink_to(actual, target_is_directory=True)
        with self.assertRaises(OSError):
            M.inspect_entry(self.config(), link / 'old')
        self.assertTrue(child.exists())

    def test_parent_swap_never_unlinks_external_target(self):
        entry = self.tmpdir / 'kod-race'
        inside = entry / 'sub'
        inside.mkdir(parents=True)
        (inside / 'keep').write_text('candidate')
        outside = self.tmp / 'outside'
        outside.mkdir()
        (outside / 'keep').write_text('protected')
        self.set_age(entry, 13 * 3600)
        cfg = self.config(apply=True)
        snapshot = M.stat_tree(entry, cfg)
        original_unlink = os.unlink
        swapped = []
        def swap(name, *args, **kwargs):
            if name == 'keep' and not swapped:
                inside.rename(entry / 'renamed')
                inside.symlink_to(outside, target_is_directory=True)
                swapped.append(True)
            return original_unlink(name, *args, **kwargs)
        with mock.patch.object(M.os, 'unlink', side_effect=swap):
            with self.assertRaises((M.Unsafe, OSError)):
                M.delete_tree(cfg, snapshot)
        self.assertEqual((outside / 'keep').read_text(), 'protected')

    def test_logging_failure_prevents_any_deletion(self):
        entry = self.tmpdir / 'kod-log-refuse'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        target = self.tmp / 'protected-log-target'
        target.write_text('keep')
        self.log.symlink_to(target)
        with self.assertRaises(OSError):
            M.run_cleanup(self.config(apply=True))
        self.assertTrue(entry.exists())
        self.assertEqual(target.read_text(), 'keep')

    def test_rc1_with_inspection_error_is_not_no_holder(self):
        runner = FakeRunner()
        runner.run = lambda *a, **k: result(1, err=b'inspection permission denied')
        with self.assertRaises(M.Unsafe):
            M.process_uses(self.config(runner=runner), self.tmpdir)

    def test_backup_window_rechecked_before_apply(self):
        entry = self.tmpdir / 'kod-window'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        with mock.patch.object(M, 'jerusalem_now', return_value=WINDOW_NOW):
            with self.assertRaises(M.Unsafe):
                M.run_cleanup(self.config(apply=True))
        self.assertTrue(entry.exists())

    def test_protect_entry_inside_candidate_protects_whole_folder(self):
        folder, bare = self.make_work()
        self.protect.write_text(str(folder / 'nested-protected') + '\n')
        self.assertIsNone(M.inspect_work(self.config(runner=FakeRunner(remote=bare)),
                                        folder, M.read_protect(self.protect)))

    def test_changed_branch_during_fetch_is_never_accepted(self):
        folder, bare = self.make_work()
        runner = FakeRunner(remote=bare)
        original = runner.run
        def run(argv, **kwargs):
            answer = original(argv, **kwargs)
            if 'fetch' in argv:
                (folder / 'new-work').write_text('unpublished')
            return answer
        runner.run = run
        with self.assertRaises(M.Unsafe):
            M.inspect_work(self.config(runner=runner), folder, M.read_protect(self.protect))
        self.assertTrue((folder / 'new-work').exists())

    def test_malformed_fetched_ref_namespace_is_refused(self):
        folder, bare = self.make_work()
        cfg = self.config(runner=FakeRunner(remote=bare))
        real = M.call_git

        def tampered(cfg_arg, *args, **kwargs):
            proc = real(cfg_arg, *args, **kwargs)
            if args and args[0] == 'for-each-ref' and 'refs/verify' in args:
                sha = proc.stdout.decode().splitlines()[0].split()[1]
                return result(0, out=proc.stdout +
                              ('refs/verify/9/main ' + sha + '\n').encode())
            return proc

        with mock.patch.object(M, 'call_git', side_effect=tampered):
            with self.assertRaises(M.Unsafe):
                M.inspect_work(cfg, folder, M.read_protect(self.protect))

    def test_malformed_local_ref_is_refused(self):
        folder, bare = self.make_work()
        cfg = self.config(runner=FakeRunner(remote=bare))
        real = M.call_git

        def tampered(cfg_arg, *args, **kwargs):
            proc = real(cfg_arg, *args, **kwargs)
            if args and args[0] == 'for-each-ref' and 'refs/heads' in args:
                return result(0, out=proc.stdout + b'refs/heads/main ' + b'0' * 40 + b'\n')
            return proc

        with mock.patch.object(M, 'call_git', side_effect=tampered):
            with self.assertRaises(M.Unsafe):
                M.inspect_work(cfg, folder, M.read_protect(self.protect))

    def test_empty_fetch_fails_closed(self):
        folder, _bare = self.make_work()
        empty = self.bare_repo('empty')
        cfg = self.config(apply=True, runner=FakeRunner(remote=empty))
        with self.assertRaises(M.Unsafe):
            M.inspect_work(cfg, folder, M.read_protect(self.protect))

    def test_apt_cache_holder_refuses_clean(self):
        (self.apt / 'old.deb').write_text('deb')
        self.set_age(self.apt, 13 * 3600)
        cfg = self.config(apply=True)
        with mock.patch.object(M, 'process_uses', side_effect=lambda c, p: p == self.apt):
            self.assertIsNone(M.inspect_apt(cfg))

    def test_proc_mapping_with_spaces_is_held(self):
        entry = self.tmpdir / 'kod-file with spaces'
        entry.mkdir()
        process = self.proc / '1234'
        (process / 'fd').mkdir(parents=True)
        (process / 'cwd').symlink_to(self.tmp)
        (process / 'maps').write_text('1-2 rw-p 0 00:00 0 ' + str(entry / 'with space') + '\n')
        self.assertTrue(M._proc_holds(self.config(), entry))

    def test_second_remote_proves_a_branch_and_fixed_auth_is_used(self):
        folder, first = self.make_work()
        self.git(folder, 'checkout', '-q', '-b', 'topic')
        (folder / 'topic').write_text('published on second remote')
        self.git(folder, 'add', 'topic')
        self.git(folder, 'commit', '-q', '-m', 'topic')
        second = self.bare_repo('second')
        self.git(folder, 'push', '-q', str(second), 'topic')
        self.git(folder, 'remote', 'add', 'second', 'https://github.com/example/second.git')
        self.set_age(folder, 4 * 86400)
        runner = FakeRunner(remote=first)
        original = runner.run
        def run(argv, **kwargs):
            if 'fetch' in argv:
                runner.remote = second if 'https://github.com/example/second.git' in argv else first
            return original(argv, **kwargs)
        runner.run = run
        self.assertIsNotNone(M.inspect_work(self.config(runner=runner), folder,
                                            M.read_protect(self.protect)))
        fetches = [call for call in runner.calls if 'fetch' in call]
        self.assertEqual(len(fetches), 2)
        self.assertTrue(all('credential.helper=!gh auth git-credential' in call for call in fetches))


    def test_exact_work_and_cache_age_boundaries(self):
        folder, bare = self.make_work()
        tracked = folder / 'README.md'
        self.set_age(tracked, 3 * 86400)
        cfg = self.config(runner=FakeRunner(remote=bare))
        self.assertIsNotNone(M.inspect_work(cfg, folder, M.read_protect(self.protect)))
        self.set_age(tracked, 3 * 86400 - 1)
        self.assertIsNone(M.inspect_work(cfg, folder, M.read_protect(self.protect)))
        entry = self.tmpdir / 'kod-boundary'
        entry.write_text('old')
        self.set_age(entry, 12 * 3600)
        self.assertIsNotNone(M.inspect_entry(cfg, entry))
        self.set_age(entry, 12 * 3600 - 1)
        self.assertIsNone(M.inspect_entry(cfg, entry))

    def test_service_rechecked_before_apply(self):
        entry = self.tmpdir / 'kod-service-race'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        runner = FakeRunner()
        original = runner.run
        checks = []
        def run(argv, **kwargs):
            if argv[0] == 'systemctl':
                checks.append(True)
                return result(3 if len(checks) == 1 else 0)
            return original(argv, **kwargs)
        runner.run = run
        with self.assertRaises(M.Unsafe):
            M.run_cleanup(self.config(apply=True, runner=runner))
        self.assertTrue(entry.exists())


    def test_window_entered_during_revalidation_preserves_candidate(self):
        entry = self.tmpdir / 'kod-late-window'
        entry.mkdir()
        self.set_age(entry, 13 * 3600)
        with mock.patch.object(M, 'jerusalem_now', side_effect=[NOW, WINDOW_NOW]):
            with self.assertRaises(M.Unsafe):
                M.run_cleanup(self.config(apply=True))
        self.assertTrue(entry.exists())

    def test_long_tree_deletion_stops_when_window_begins(self):
        entry = self.tmpdir / 'kod-window-mid-tree'
        entry.mkdir()
        for name in ('first', 'second'):
            (entry / name).write_text('fixture')
        self.set_age(entry, 13 * 3600)
        cfg = self.config(apply=True)
        snapshot = M.stat_tree(entry, cfg)
        with mock.patch.object(M, 'jerusalem_now', side_effect=[NOW, WINDOW_NOW]):
            with self.assertRaises(M.Unsafe):
                M.delete_tree(cfg, snapshot)
        self.assertTrue((entry / 'first').exists())
        self.assertFalse((entry / 'second').exists())


    def test_hidden_tracked_modifications_never_qualify_for_deletion(self):
        for flag in ('--skip-worktree', '--assume-unchanged'):
            with self.subTest(flag=flag):
                folder, bare = self.make_work(name='kod-hidden-' + flag[2:] + '-work')
                self.git(folder, 'update-index', flag, 'README.md')
                (folder / 'README.md').write_text('only unpublished copy')
                self.assertEqual(self.git(folder, 'status', '--porcelain').stdout, b'')
                # status can refresh index mtime; model three days of inactivity
                # AFTER that observation, as the real cleanup would see it.
                self.set_age(folder, 4 * 86400)
                runner = FakeRunner(remote=bare)
                cfg = self.config(apply=True, runner=runner)
                with self.assertRaisesRegex(M.Unsafe, 'index flag'):
                    M.inspect_work(cfg, folder, M.read_protect(self.protect))
                self.run_main(cfg)
                self.assertEqual((folder / 'README.md').read_text(), 'only unpublished copy')
                self.assertEqual(runner.count('fetch'), 0)


    def test_hidden_index_flags_introduced_after_collection_are_refused(self):
        for flag in ('--skip-worktree', '--assume-unchanged'):
            with self.subTest(flag=flag):
                folder, bare = self.make_work(name='kod-late-' + flag[2:] + '-work')
                cfg = self.config(apply=True, runner=FakeRunner(remote=bare))
                decision = M.inspect_work(cfg, folder, M.read_protect(self.protect))
                self.assertIsNotNone(decision)
                self.git(folder, 'update-index', flag, 'README.md')
                (folder / 'README.md').write_text('only late unpublished copy')
                with self.assertRaises(M.Unsafe):
                    M.revalidate(cfg, decision)
                self.assertEqual((folder / 'README.md').read_text(), 'only late unpublished copy')


class AccountingTests(CleanupFixture):
    def log_lines(self, marker):
        return [line for line in self.log.read_text().splitlines() if marker in line]

    def test_tree_success_logs_actual_files_and_bytes_without_children(self):
        entry = self.tmpdir / 'kod-accounting'
        (entry / 'nested' / 'empty').mkdir(parents=True)
        (entry / 'a').write_bytes(b'12345')
        (entry / 'nested' / 'b').write_bytes(b'1234567')
        (entry / 'link').symlink_to('a')
        self.set_age(entry, 13 * 3600)
        self.run_main(self.config(apply=True))
        self.assertFalse(entry.exists())
        lines = self.log_lines('F ' + str(entry) + ' ')
        success = [line for line in lines if ' BEGIN ' not in line]
        self.assertEqual(len(success), 1)
        self.assertIn('removed files=3 bytes=13', success[0])
        self.assertNotIn(str(entry / 'nested'), success[0])
        begin = [line for line in lines if ' BEGIN ' in line]
        self.assertEqual(len(begin), 1)
        self.assertIn('planned files=3 bytes=13', begin[0])

    def test_dry_run_labels_counts_as_planned_only(self):
        entry = self.tmpdir / 'kod-planned'
        entry.mkdir()
        (entry / 'blob').write_bytes(b'1234')
        self.set_age(entry, 13 * 3600)
        _decisions, out = self.run_main(self.config())
        line = [item for item in out.splitlines() if 'F ' + str(entry) in item][0]
        self.assertIn('planned files=1 bytes=4', line)
        self.assertNotIn('removed files=', line)
        self.assertTrue(entry.exists())

    def test_partial_deletion_reports_planned_and_actual_counts(self):
        entry = self.tmpdir / 'kod-partial'
        entry.mkdir()
        (entry / 'a').write_bytes(b'aa')
        (entry / 'b').write_bytes(b'bbbb')
        self.set_age(entry, 13 * 3600)
        cfg = self.config(apply=True)
        decision = M.inspect_entry(cfg, entry)
        self.assertIsNotNone(decision)
        real_unlink = os.unlink

        def flaky(name, *args, **kwargs):
            if name == 'b':
                return real_unlink(name, *args, **kwargs)
            raise OSError('injected unlink failure')

        with mock.patch.object(M.os, 'unlink', side_effect=flaky):
            with self.assertRaises(M.Unsafe):
                M.perform(cfg, decision, dry_run=False)
        # Reverse deletion order removes 'b' first, then 'a' fails.
        self.assertIn('planned files=2 bytes=6, removed files=1 bytes=4',
                      self.log.read_text())
        self.assertTrue((entry / 'a').exists())
        self.assertFalse((entry / 'b').exists())

    def test_hardlinks_and_symlink_payload_are_counted_per_entry(self):
        entry = self.tmpdir / 'kod-links'
        entry.mkdir()
        (entry / 'hard-a').write_bytes(b'12345')
        os.link(entry / 'hard-a', entry / 'hard-b')
        (entry / 'soft').symlink_to('relative-target')
        self.set_age(entry, 13 * 3600)
        self.run_main(self.config(apply=True))
        line = [item for item in self.log_lines('F ' + str(entry) + ' ')
                if ' BEGIN ' not in item][0]
        self.assertIn('removed files=3 bytes=25', line)   # 5 + 5 + len('relative-target')
        self.assertIn('size=25', line)

    def test_empty_directory_counts_zero_files_and_bytes(self):
        entry = self.tmpdir / 'kod-empty'
        (entry / 'sub').mkdir(parents=True)
        self.set_age(entry, 13 * 3600)
        self.run_main(self.config(apply=True))
        line = [item for item in self.log_lines('F ' + str(entry) + ' ')
                if ' BEGIN ' not in item][0]
        self.assertIn('removed files=0 bytes=0', line)

    def test_single_file_target_counts_one_file(self):
        entry = self.tmpdir / 'kod-single-file'
        entry.write_bytes(b'123456')
        self.set_age(entry, 13 * 3600)
        self.run_main(self.config(apply=True))
        line = [item for item in self.log_lines('F ' + str(entry) + ' ')
                if ' BEGIN ' not in item][0]
        self.assertIn('removed files=1 bytes=6', line)

    def test_work_target_logs_removed_counts(self):
        folder, bare = self.make_work()
        self.run_main(self.config(apply=True, runner=FakeRunner(remote=bare)))
        self.assertFalse(folder.exists())
        line = [item for item in self.log_lines('E ' + str(folder) + ' ')
                if ' BEGIN ' not in item][0]
        self.assertIn('removed files=', line)
        self.assertIn('bytes=', line)

    def test_command_targets_dry_run_reports_no_removals(self):
        (self.apt / 'old.deb').write_bytes(b'deb')
        self.set_age(self.apt, 13 * 3600)
        _decisions, out = self.run_main(self.config())
        docker = [line for line in out.splitlines() if 'docker builder prune' in line][0]
        self.assertIn('files=not-measurable bytes=0 measured-by=df-delta', docker)
        self.assertIn('command not run', docker)
        apt = [line for line in out.splitlines() if 'apt-get clean' in line][0]
        self.assertIn('files=not-measurable bytes=0 measured-by=df-delta', apt)

    def command_decision(self, cfg, kind):
        if kind == 'apt':
            (self.apt / 'old.deb').write_bytes(b'deb')
            self.set_age(self.apt, 13 * 3600)
            return M.inspect_apt(cfg)
        return M.inspect_docker(cfg)

    def measured_runner(self, outcome=0, after=1421, source='fixture-fs'):
        runner = FakeRunner()
        original = runner.run
        samples = []

        def run(argv, **kwargs):
            if argv[0] == 'df':
                runner.calls.append(list(argv))
                samples.append(True)
                if len(samples) == 2 and isinstance(after, Exception):
                    raise after
                value = 1000 if len(samples) == 1 else after
                device = 'fixture-fs' if len(samples) == 1 else source
                return result(0, out=f'Filesystem Avail\n{device} {value}\n'.encode())
            if tuple(argv) in (M.APT_CLEAN, M.DOCKER_PRUNE):
                # BEGIN must be durable before either action is attempted.
                self.assertIn(' BEGIN ', self.log.read_text())
                runner.calls.append(list(argv))
                if isinstance(outcome, Exception):
                    raise outcome
                return result(outcome)
            return original(argv, **kwargs)

        runner.run = run
        return runner

    def test_command_success_measures_each_target_filesystem_delta(self):
        for kind in ('apt', 'docker'):
            with self.subTest(kind=kind):
                runner = self.measured_runner()
                cfg = self.config(apply=True, runner=runner)
                decision = self.command_decision(cfg, kind)
                M.perform(cfg, decision, False)
                lines = self.log_lines('F ' + str(decision.path) + ' ')
                self.assertIn('files=not-measurable bytes=421 measured-by=df-delta', lines[-1])
                samples = [call for call in runner.calls if call[0] == 'df']
                expected = str(self.apt if kind == 'apt' else self.tmp)
                self.assertEqual([call[-1] for call in samples], [expected, expected])

    def test_command_nonzero_exit_records_partial_delta_and_refuses(self):
        for kind in ('apt', 'docker'):
            with self.subTest(kind=kind):
                runner = self.measured_runner(outcome=7)
                cfg = self.config(apply=True, runner=runner)
                decision = self.command_decision(cfg, kind)
                with self.assertRaises(M.Unsafe):
                    M.perform(cfg, decision, False)
                line = self.log.read_text().splitlines()[-1]
                self.assertIn('files=not-measurable bytes=421 measured-by=df-delta', line)
                self.assertIn('refused: command failed, rc=7', line)

    def test_command_timeout_records_partial_delta_and_refuses(self):
        for kind in ('apt', 'docker'):
            with self.subTest(kind=kind):
                runner = self.measured_runner(outcome=subprocess.TimeoutExpired('fixture', 600))
                cfg = self.config(apply=True, runner=runner)
                decision = self.command_decision(cfg, kind)
                with self.assertRaises(Exception) as caught:
                    M.perform(cfg, decision, False)
                self.assertIsInstance(caught.exception, M.Unsafe)
                line = self.log.read_text().splitlines()[-1]
                self.assertIn('files=not-measurable bytes=421 measured-by=df-delta', line)
                self.assertIn('refused: command timed out', line)

    def test_command_delta_preserves_negative_filesystem_observation(self):
        runner = self.measured_runner(after=900)
        cfg = self.config(apply=True, runner=runner)
        M.perform(cfg, self.command_decision(cfg, 'docker'), False)
        self.assertIn('files=not-measurable bytes=-100 measured-by=df-delta', self.log.read_text())

    def test_command_after_measurement_failure_does_not_fabricate_delta(self):
        for after, source in ((OSError('injected df failure'), 'fixture-fs'),
                              (1421, 'changed-filesystem')):
            with self.subTest(after=after, source=source):
                runner = self.measured_runner(after=after, source=source)
                cfg = self.config(apply=True, runner=runner)
                with self.assertRaises(M.Unsafe):
                    M.perform(cfg, self.command_decision(cfg, 'docker'), False)
                self.assertIn('files=not-measurable bytes=not-measurable measured-by=df-delta',
                              self.log.read_text().splitlines()[-1])

    def test_command_before_measurement_failure_prevents_action(self):
        for kind in ('apt', 'docker'):
            with self.subTest(kind=kind):
                runner = FakeRunner()
                cfg = self.config(apply=True, runner=runner)
                decision = self.command_decision(cfg, kind)
                with mock.patch.object(M, 'filesystem_available', side_effect=M.Unsafe('df failed')):
                    with self.assertRaises(M.Unsafe):
                        M.perform(cfg, decision, False)
                self.assertFalse(any(tuple(c) == decision.argv for c in runner.calls))
                self.assertIn('bytes=0 measured-by=df-delta', self.log.read_text().splitlines()[-1])

    def test_command_measurement_identity_change_prevents_action(self):
        runner = self.measured_runner()
        cfg = self.config(apply=True, runner=runner)
        decision = self.command_decision(cfg, 'docker')
        real = cfg.lstat
        calls = []

        def changed(path):
            info = real(path)
            if path == self.tmp:
                calls.append(True)
                if len(calls) == 2:
                    return types.SimpleNamespace(st_mode=info.st_mode, st_dev=info.st_dev,
                                                 st_ino=info.st_ino + 1)
            return info

        cfg = self.config(apply=True, runner=runner, lstat=changed)
        with self.assertRaises(M.Unsafe):
            M.perform(cfg, decision, False)
        self.assertFalse(any(tuple(c) == decision.argv for c in runner.calls))

    def test_command_invalid_df_before_sample_prevents_action(self):
        for output in (b'', b'Filesystem Avail\nfixture-fs nope\n'):
            with self.subTest(output=output):
                runner = FakeRunner()
                original = runner.run

                def run(argv, **kwargs):
                    if argv[0] == 'df':
                        return result(0, out=output)
                    return original(argv, **kwargs)

                runner.run = run
                cfg = self.config(apply=True, runner=runner)
                decision = self.command_decision(cfg, 'apt')
                with self.assertRaises(M.Unsafe):
                    M.perform(cfg, decision, False)
                self.assertEqual(runner.count('apt-get'), 0)

    def test_command_measurement_backup_race_prevents_action(self):
        runner = self.measured_runner()
        cfg = self.config(apply=True, runner=runner)
        decision = self.command_decision(cfg, 'docker')
        with mock.patch.object(M, 'service_inactive', side_effect=[True, True, False]):
            with self.assertRaises(M.Unsafe):
                M.perform(cfg, decision, False)
        self.assertFalse(any(tuple(c) == decision.argv for c in runner.calls))

    def test_command_log_failure_prevents_action_and_measurement(self):
        runner = self.measured_runner()
        cfg = self.config(apply=True, runner=runner)
        decision = self.command_decision(cfg, 'docker')
        with mock.patch.object(M, 'log_decision', side_effect=OSError('log refused')):
            with self.assertRaises(OSError):
                M.perform(cfg, decision, False)
        self.assertFalse(any(c[0] == 'df' or tuple(c) == decision.argv for c in runner.calls))



class FixtureClockTests(CleanupFixture):
    def test_apply_clock_matches_fixed_planning_clock(self):
        self.assertEqual(M.jerusalem_now(), self.config().now)
        self.assertFalse(M.in_window(M.jerusalem_now()))

    def test_backup_window_override_restores_fixture_clock(self):
        with mock.patch.object(M, 'jerusalem_now', return_value=WINDOW_NOW):
            self.assertTrue(M.in_window(M.jerusalem_now()))
        self.assertEqual(M.jerusalem_now(), NOW)


class BoundedDescriptorTests(CleanupFixture):
    """Descriptor ownership must stay bounded as tree size grows."""

    def make_wide(self, packages):
        entry = self.tmp / 'entry'
        if entry.exists():
            shutil.rmtree(entry)
        for index in range(packages):
            dist = entry / ('package-%03d' % index) / 'dist'
            dist.mkdir(parents=True)
            (dist / 'blob').write_text('x' * (index + 1))
        (self.tmp / 'outside-sentinel').write_text('keep')
        self.assertTrue(str(entry.resolve()).startswith(
            str(pathlib.Path(self.tmp).resolve()) + os.sep))
        return entry

    def make_deep(self, depth):
        entry = self.tmp / 'entry'
        if entry.exists():
            shutil.rmtree(entry)
        current = entry
        for _ in range(depth):
            current = current / 'dist'
            current.mkdir(parents=True)
        (current / 'leaf').write_text('x')
        return entry

    def run_child(self, mode, timeout=180):
        proc = subprocess.run(
            [sys.executable, '-c', CHILD_SCRIPT, str(SCRIPT), str(self.tmp), mode],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=str(HERE),
            timeout=timeout)
        self.assertEqual(proc.returncode, 0,
                         proc.stderr.decode(errors='replace')[-4000:])
        values = {}
        for token in proc.stdout.decode().split():
            key, _, value = token.partition('=')
            values[key] = int(value)
        return values

    def test_wide_tree_snapshots_and_deletes_under_low_nofile(self):
        self.make_wide(70)             # more directories than the soft limit
        values = self.run_child('wide')
        self.assertEqual(values['count'], 1 + 3 * 70)
        self.assertLessEqual(values['peak'], 4)
        self.assertEqual(values['opened'], 0)
        self.assertEqual(values['after'], values['baseline'])
        self.assertTrue((self.tmp / 'outside-sentinel').exists())

    def test_deep_tree_snapshots_under_low_nofile(self):
        self.make_deep(70)             # deeper than the soft limit
        values = self.run_child('deep')
        self.assertEqual(values['count'], 70 + 2)
        self.assertLessEqual(values['peak'], 4)
        self.assertEqual(values['opened'], 0)
        self.assertEqual(values['after'], values['baseline'])

    def test_peak_descriptor_use_is_independent_of_tree_size(self):
        peaks = []
        for packages in (5, 70):
            self.make_wide(packages)
            values = self.run_child('wide')
            peaks.append(values['peak'])
            self.assertLessEqual(values['peak'], 4)
        self.assertEqual(peaks[0], peaks[1])

    def test_injected_fstat_failure_releases_every_descriptor(self):
        self.make_wide(20)
        values = self.run_child('fstat-error')
        self.assertEqual(values['error_opened'], 0)
        self.assertEqual(values['error_after'], values['baseline'])
        self.assertLessEqual(values['error_peak'], 4)
        self.assertEqual(values['opened'], 0)
        self.assertEqual(values['after'], values['baseline'])

    def test_late_prevalidation_mismatch_prevents_any_deletion(self):
        entry = self.tmpdir / 'kod-late-mismatch'
        (entry / 'sub').mkdir(parents=True)
        for name in ('a', 'b', 'c'):
            (entry / 'sub' / name).write_text('same')
        cfg = self.config()
        snapshot = M.stat_tree(entry, cfg)
        victim = pathlib.Path(snapshot[-1][0])
        victim.write_text('changed-size')
        with self.assertRaises(M.Unsafe):
            M.delete_tree(cfg, snapshot)
        for name in ('a', 'b', 'c'):
            self.assertTrue((entry / 'sub' / name).exists(), name)

    def test_ancestor_replacement_cannot_redirect_deletion(self):
        entry = self.tmpdir / 'kod-ancestor'
        sub = entry / 'sub'
        sub.mkdir(parents=True)
        (sub / 'keep').write_text('inside')
        outside = self.tmp / 'outside-ancestor'
        outside.mkdir()
        (outside / 'keep').write_text('protected')
        cfg = self.config()
        snapshot = M.stat_tree(entry, cfg)
        sub.rename(entry / 'sub-real')
        sub.symlink_to(outside, target_is_directory=True)
        with self.assertRaises((M.Unsafe, OSError)):
            M.delete_tree(cfg, snapshot)
        self.assertEqual((outside / 'keep').read_text(), 'protected')
        self.assertTrue((entry / 'sub-real' / 'keep').exists())


if __name__ == '__main__':
    unittest.main(verbosity=2)
