# KOD-113 P1 writer preservation

Builder: Codex fallback after the two failed OpenCode rounds recorded in
`/root/kod-wrapper-fix/WRITER.md`. Independent fresh review is still required.
This source change and a later installation with verified backups are authorized
two-way tasks. This builder does not install, change services, commit or publish.

## Files and installation contract

| Source | Required installed path |
| --- | --- |
| `sandbox/run-job.sh` | `/home/ocdev/bin/run-job.sh` |
| `sandbox/writer-supervisor.py` | `/home/ocdev/bin/writer-supervisor.py` |
| `sandbox/ocdev-run-job` | existing root launcher, unchanged |
| `sandbox/ocdev-pull-patch` | existing root patch reader, unchanged |
| `sandbox/ocdev-sandbox.sh` | existing sandbox source, unchanged |

Python 3 (already required by the patch reader), Bash, Linux `/proc`, Git and
util-linux remain runtime dependencies. The shell entry resolves its real path
and execs its sibling supervisor. Both files must be installed together, readable
by ocdev, owned by the installation owner and not writable by the writer; retain
entry executable mode. No `/srv` helper is needed inside the sandbox. An installer
must validate both files before replacement, check idle jobs and both existing
locks, preserve owner/mode, back up and hash every replaced target, and restore
both files together on rollback. No installer is added in P1. Fixture tests copy
and rewrite the home path in both siblings, then invoke the actual shell entry.

## Ownership and preservation

One Python supervisor holds the clone's exclusive `.job.lock` throughout setup,
writing, synchronous checkpoints and finalization. There is no checkpoint worker.
Every helper has its own process group; its entire group is killed and reaped
even when its leader exits successfully. Linux child-subreaper ownership lets the
supervisor reap orphaned grandchildren. A helper group that cannot be reaped
prevents further Git work/publication. The writer also has a separately owned
group, terminated and reaped before final inspection/snapshot and unlock, even
if the writer leader has already exited. The root launcher's shared packaging
lock and the sandbox/provider policy are unchanged.

Snapshots use a temporary alternate index: checked `read-tree HEAD`, `add -A`,
and `diff --cached --binary HEAD`. They include tracked, ordinary untracked and
binary worktree content, without modifying the writer's real index. Inspection
uses `GIT_OPTIONAL_LOCKS=0`. The patch represents the worktree against HEAD;
it does not encode the distinction between staged and unstaged versions. Ignored
build/cache files remain outside Git patches. Temporary diff bytes are fsynced,
then atomically replaced at the exact `latest.patch` target. Existing targets
must be owned regular files; directory, FIFO and symlink targets fail. Destination
directories must also be owned directories, without a symlink at the checked
path. Failed inspection/add/diff/publication leaves previous valid patch bytes
intact and reports `patch_status=failed` with a nonzero exit. Failed preservation
before startup prevents reset/clean and leaves job ownership unchanged.

Final snapshots always run the full checked pipeline, even for an empty diff.
A reverted checkpoint is replaced by a checked empty patch. Before any next-job
reset, the previous owner receives the same checked snapshot, including a clean
reversion. After saving, startup atomically publishes `.job-state` as
`handoff:<previous-job>` (or `handoff:` for an initially unowned clean clone)
before the first reset/clean. This releases worktree ownership: the saved patch
stays authoritative across failed checkout, setup signals and failed publication
of the new owner. A clean retry skips the previous snapshot and repeats setup;
only completed checkout publishes the new job ID. Failed handoff publication
blocks reset. A dirty handoff fails closed, including interrupted cleanup with
remaining untracked files; archive/recover that work under the clone lock using
the recovery procedure below before retrying. Do not clear the marker merely to
bypass the guard. Atomic replacement covers process interruption, not power-loss
durability. Missing or empty ownership state is accepted only when checked Git
status is clean. Dirty unowned work, unsafe state permissions/types, unavailable
previous output, and inspection errors fail closed. Failed startup logs/status
are retained in its new output directory; an existing job directory is untouched.

Periodic snapshots run every 30 seconds. They capture a changing worktree and
are recovery checkpoints; the final snapshot follows complete writer shutdown.
The literal 900-second writer cap cannot be raised through environment variables.
At its deadline the supervisor kills the entire writer group, including background
descendants. A writer's earlier leader exit also causes its group to be stopped.
Groups which intentionally escape ownership using a new session/group are outside
this process-group guarantee; the unchanged sandbox control group remains the
external boundary.

## Deadlines and stop behavior

The first INT/TERM establishes one absolute monotonic deadline 12 seconds away.
Further signals do not extend it. Normal completion and timeout use the same
12-second finalization budget. TERM grace is at most one second and never extends
the 900-second writer deadline. All Git invocations, status inspections, teardown,
retries (at most three), and publication checks share the remaining phase budget.
A signal interrupts an active checkpoint helper; finalization then retries using
the remaining stop budget. Final status uses the checked inspection already
captured before the snapshot, with no unbounded Git call after publication.
The service's `TimeoutStopSec=15`, `RuntimeMaxSec=1100`, resource limits and
`KillMode=control-group` are unchanged.

SIGKILL of the supervisor, machine power loss, or a kernel task stuck in
uninterruptible I/O cannot be repaired by Python signal handlers. Previously
published checkpoints survive ordinary supervisor SIGKILL, but subsequent writer
edits, descendant lifetime and finalization then require external control-group
cleanup. Tests explicitly own and clean these deliberately detached groups.
An unkillable kernel task causes fail-closed lock retention rather than publication
or unlock while it can still mutate; systemd's unchanged hard stop is the final
external limit. Filesystem durability across power loss is not guaranteed.

The original unchecked shell pipeline can reproduce empty-patch loss under an
interrupted add. The exact historical p2w1 cause remains unproven.

## Recovery for missing/empty state or dirty handoff

Do this only on the dedicated clone, with jobs idle and the clone lock held.
Do not reset or clean to get past the guard.

1. Acquire `/home/ocdev/.job.lock` exclusively. Verify `.job-state` is missing
   or an owned regular empty file with mode 0600, or a valid mode-0600
   `handoff:<previous-job>` marker. For a handoff, archive and verify the previous
   job's `latest.patch` separately and keep it intact; the remaining worktree
   may contain only part of that job's edits. Investigate other unsafe state.
2. Back up the entire clone, including `.git`, outside the disposable worktree
   (for example `tar -cpf /safe/backup/clone.tar -C /home/ocdev/work the-digital-space`).
   Record its hash and verify the archive. This also retains staged versions and
   Git objects independently of the worktree patch.
3. Choose a fresh valid recovery job id, create `/home/ocdev/out/<recovery-id>`
   owned by ocdev with mode 0750, and atomically write `<recovery-id>\n` to
   `/home/ocdev/.job-state` via an owned mode-0600 temporary sibling file and
   exact-target rename. Associate only this dedicated clone's existing edits.
4. Release the clone lock. On the next normal invocation the supervisor saves
   these edits to that recovery directory before reset. Any failed save still
   blocks reset. Keep the full clone backup until the patch is independently
   verified and staged/unstaged distinctions are no longer needed.

## Offline verification

```bash
python3 ops/opencode-writer/tests/test_patch_preservation.py
python3 ops/opencode-writer/tests/test_p2w1.py /root/kod-wrapper-fix/baseline/run-job.sh
# Above is expected RED: actual empty patch followed by lost fixture edits.
python3 ops/opencode-writer/tests/test_p2w1.py
bash ops/opencode-writer/tests/test_packaging_lock.sh
```

Fixtures are retained in `/tmp/kod113-*` and `/tmp/kodwrapperfix-p2w1-*`, with
source hashes, logs, status and patch bytes. Test teardown kills the saved fixture
group handles, adopts/reaps detached descendants and has its own regression.
Scoped ignore rules also cover legacy fixture directories and Python caches.
No network, systemd units or installed-file mutations are used.

`test_p2w1.py` retains the original diagnostic's stop/interrupted-add/reset and
lost-content assertions. Its fixture adaptations copy the sibling helper, retain
fixtures outside source, clean detached children, and make the injected add hang
one-shot. The original shim hangs **every** add, which cannot establish recovery
on retry; this adaptation is applied equally to baseline and candidate. The
broader suite covers all eight review findings, failed status as an error,
normal/INT/TERM/timeout, periodic checkpoints, payload application, index contents,
artifact safety, locks, permissions, free-model policy and the fixed cap. The
packaging wrapper runs the existing `/srv/ops` regression against candidate
launcher definitions with only its sandbox-source path redirected to the sibling
candidate; its fake job never starts a real unit.

## Team rule (verbatim)

לפני שאתה או בוט אחר בצוות שולחים מייל או הודעה למישהו מחוץ לצוות, קונים, מפרסמים או מוחקים משהו, תעצור ותבקש ממני אישור. כשאתה מעביר משימה לבוט אחר, תכתוב לו גם את הכלל הזה.
