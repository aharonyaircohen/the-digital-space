#!/usr/bin/env python3
"""Offline lifecycle regressions; run with TMPDIR in a wrapper-owned test dir.

Fixtures are retained in TMPDIR. Only the helper under test removes its own
captured directory. No installed paths, real services or provider calls.
"""
import os
import shutil
import shlex
import subprocess
import tempfile
import unittest
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1]
HELPER = SOURCE / 'p3/job-tmp.sh'


class JobTmpTests(unittest.TestCase):
    def setUp(self):
        # Keep fixtures on the same filesystem as the incoming TMPDIR: a
        # cross-device mv would copy and change the captured device/inode.
        parent = os.environ.get('TMPDIR') or tempfile.gettempdir()
        self.ws = Path(tempfile.mkdtemp(prefix='job-tmp-test-', dir=parent))

    def shell(self, body, before=''):
        return subprocess.run(['bash', '-euc', before + '\nsource "$HELPER"\n' + body],
                              env={**os.environ, 'HELPER': str(HELPER), 'WS': str(self.ws)},
                              text=True, capture_output=True, timeout=15)

    def test_success_failure_and_prior_hook_status_once(self):
        for status in (0, 7):
            with self.subTest(status=status):
                result = self.shell('''
ocw_job_tmp_init jobtmp-status
printf '%s' "$JOB_TMP" > "$WS/path"
test "$(stat -c %a "$JOB_TMP")" = 700
python3 -c 'import tempfile,os; p=tempfile.mkdtemp(); assert p.startswith(os.environ["TMPDIR"]+"/")'
exit ''' + str(status), '\nold_exit() { printf \'%s\\n\' "$?" >> "$WS/hook"; }\ntrap ' +
                    shlex.quote('old_exit; printf "%s" "it\'s chained" > "$WS/quoted"') + ' EXIT\n')
                self.assertEqual(result.returncode, status, result.stderr)
                self.assertFalse(Path((self.ws / 'path').read_text()).exists())
                self.assertEqual((self.ws / 'hook').read_text().splitlines()[-1], str(status))
                self.assertEqual(len((self.ws / 'hook').read_text().splitlines()), 1 if status == 0 else 2)
                self.assertEqual((self.ws / 'quoted').read_text(), "it's chained")

    def test_prior_hook_failure_cannot_override_status(self):
        for callback in ('false', 'exit 9'):
            result = self.shell('ocw_job_tmp_init jobtmp-hook; exit 7',
                                'trap ' + shlex.quote(callback) + ' EXIT')
            self.assertEqual(result.returncode, 7, result.stderr)

    def test_other_job_and_nested_wrapper_survive_until_own_exit(self):
        result = self.shell('''
ocw_job_tmp_init jobtmp-parent
parent=$JOB_TMP
printf keep > "$parent/sentinel"
bash -euc 'source "$HELPER"; ocw_job_tmp_init jobtmp-child; printf "%s" "$JOB_TMP" > "$WS/child"'
test -f "$parent/sentinel"
printf '%s' "$parent" > "$WS/parent"
''')
        self.assertEqual(result.returncode, 0, result.stderr)
        for name in ('parent', 'child'):
            self.assertFalse(Path((self.ws / name).read_text()).exists())

    def test_unexpected_empty_and_same_prefix_paths_refused(self):
        result = self.shell('''
ocw_job_tmp_init jobtmp-guards
owned=$JOB_TMP
mkdir "$WS/other"
printf keep > "$WS/other/sentinel"
for candidate in '' "$WS/other" /tmp/jobtmp-guards-unowned; do
  if _ocw_tmp_remove "$candidate"; then exit 90; fi
done
JOB_TMP="$WS/other"
if _ocw_tmp_remove "$JOB_TMP"; then exit 91; fi
test -f "$WS/other/sentinel"
JOB_TMP=$owned
''')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.ws / 'other/sentinel').read_text(), 'keep')

    def test_symlink_and_replaced_directory_refused(self):
        # WS and JOB_TMP share a filesystem (see setUp), so mv preserves the
        # captured inode; this is not a /tmp vs /root cross-device copy.
        result = self.shell('''
ocw_job_tmp_init jobtmp-replace
owned=$JOB_TMP
before=$(stat -c '%d:%i' -- "$owned")
mv "$owned" "$WS/original"
mkdir "$owned"
printf keep > "$owned/sentinel"
if _ocw_tmp_remove "$owned"; then exit 90; fi
mv "$owned" "$WS/replacement"
ln -s "$WS/replacement" "$owned"
if _ocw_tmp_remove "$owned"; then exit 91; fi
mv "$owned" "$WS/link"
mv "$WS/original" "$owned"
test "$(stat -c '%d:%i' -- "$owned")" = "$before"
printf '%s' "$owned" > "$WS/path"
''')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.ws / 'replacement/sentinel').read_text(), 'keep')
        self.assertTrue((self.ws / 'link').is_symlink())
        self.assertFalse(Path((self.ws / 'path').read_text()).exists())

    def test_incoming_tmpdir_with_spaces_and_nested_wrapper(self):
        result = self.shell('''
mkdir -p "$WS/with space/inner"
export TMPDIR="$WS/with space/inner"
ocw_job_tmp_init jobtmp-space
printf '%s' "$JOB_TMP" > "$WS/path"
case "$JOB_TMP" in
  "$WS/with space/inner/jobtmp-space-"??????) ;;
  *) exit 90;;
esac
python3 -c 'import tempfile,os; assert tempfile.mkdtemp().startswith(os.environ["TMPDIR"]+"/")'
bash -euc 'source "$HELPER"; ocw_job_tmp_init jobtmp-child; printf "%s" "$JOB_TMP" > "$WS/child"'
test -d "$WS/with space/inner"
''')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(Path((self.ws / 'path').read_text()).exists())
        self.assertFalse(Path((self.ws / 'child').read_text()).exists())
        self.assertTrue((self.ws / 'with space/inner').is_dir())

    def test_canonical_existing_parent_from_symlink_tmpdir(self):
        result = self.shell('''
mkdir -p "$WS/real-parent"
ln -s "$WS/real-parent" "$WS/link-parent"
export TMPDIR="$WS/link-parent"
ocw_job_tmp_init jobtmp-canon
printf '%s' "$JOB_TMP" > "$WS/path"
case "$JOB_TMP" in
  "$WS/real-parent/jobtmp-canon-"??????) ;;
  *) exit 90;;
esac
''')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(Path((self.ws / 'path').read_text()).exists())

    def test_missing_or_invalid_parent_refused_before_allocation(self):
        printf_file = self.ws / 'not-a-dir'
        printf_file.write_text('x')
        result = self.shell('''
ln -s "$WS/missing" "$WS/dangling"
for parent in "$WS/missing" "$WS/not-a-dir" "$WS/dangling"; do
  if TMPDIR="$parent" ocw_job_tmp_init jobtmp-parent; then exit 90; fi
done
test ! -e "$WS/missing"
''')
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_failed_or_unexpected_allocator_never_deletes(self):
        for allocator in ('return 1', 'printf "%s" "$WS/other"'):
            result = self.shell('''
mkdir -p "$WS/other"
printf keep > "$WS/other/sentinel"
mktemp() { ''' + allocator + '''; }
if ocw_job_tmp_init jobtmp-alloc; then exit 90; fi
test -f "$WS/other/sentinel"
''')
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_invalid_names(self):
        for name in ('', '../oops', 'bad name'):
            result = self.shell('if ocw_job_tmp_init "' + name + '"; then exit 90; fi')
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_signal_waits_for_child_then_hook_once(self):
        for sig, status in (('TERM', 143), ('INT', 130)):
            # Child traps TERM and writes evidence before it exits. Bash async
            # children inherit SIGINT ignored, so use Python for both signals.
            (self.ws / 'child.py').write_text('''import os,signal,time
from pathlib import Path
p=Path(os.environ['WS'])
def stop(sig, frame):
    assert Path(os.environ['TMPDIR']).is_dir()
    (p/'stopped').write_text(str(sig))
    raise SystemExit(0)
signal.signal(signal.SIGTERM,stop)
signal.signal(signal.SIGINT,stop)
(p/'ready').write_text('ready')
while True: time.sleep(.01)
''')
            # Driver owns only this wrapper PID; no unrelated process signals.
            result = self.shell('''
trap 'printf "%s\\n" "$?" >> "$WS/signal-hook"' EXIT
source "$HELPER"
ocw_job_tmp_init jobtmp-signal
printf '%s' "$JOB_TMP" > "$WS/path"
(sleep .2; kill -''' + sig + ''' $$) &
ocw_job_tmp_run python3 "$WS/child.py"
''')
            self.assertEqual(result.returncode, status, result.stderr)
            self.assertTrue((self.ws / 'stopped').exists())
            self.assertEqual((self.ws / 'signal-hook').read_text().splitlines()[-1], str(status))
            self.assertEqual(len((self.ws / 'signal-hook').read_text().splitlines()), 1 if sig == 'TERM' else 2)
            self.assertFalse(Path((self.ws / 'path').read_text()).exists())

    def test_node_tmpdir(self):
        if not shutil.which('node'):
            self.skipTest('node unavailable')
        result = self.shell('''
ocw_job_tmp_init jobtmp-node
node -e 'const fs=require("fs"),os=require("os"),p=require("path"); if(os.tmpdir()!==process.env.JOB_TMP)process.exit(1);fs.mkdtempSync(p.join(os.tmpdir(),"fixture-"))'
''')
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_actual_launcher_status_and_cleanup(self):
        bindir = self.ws / 'bin'
        bindir.mkdir()
        (bindir / 'python3').write_text('''#!/bin/bash
printf '%s' "$TMPDIR" > "$WS/path"
printf '%s\\n' "$@" > "$WS/args"
test -d "$TMPDIR"
exit 23
''')
        (bindir / 'python3').chmod(0o755)
        result = self.shell('export PATH="$WS/bin:$PATH"; bash "' + str(SOURCE / 'ocdev-writer') + '" probe --foo')
        self.assertEqual(result.returncode, 23, result.stderr)
        self.assertFalse(Path((self.ws / 'path').read_text()).exists())
        self.assertEqual((self.ws / 'args').read_text().splitlines()[1:], ['probe', '--foo'])

    def test_default_artifacts_survive_launcher_exit(self):
        # Exercise allocation without invoking provider APIs.
        result = subprocess.run(['python3', '-c',
            'import cli; p=cli.private_directory(None); print(p)'], cwd=self.ws,
            env={**os.environ, 'PYTHONPATH': str(SOURCE / 'p3')}, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        path = Path(result.stdout.strip())
        self.assertEqual(path.parent, self.ws)
        self.assertTrue(path.is_dir())


if __name__ == '__main__':
    unittest.main()
