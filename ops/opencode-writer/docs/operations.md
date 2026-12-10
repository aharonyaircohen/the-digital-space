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

## KOD-113 P2: offline ripgrep provisioner

Builder: Codex fallback after two failed OpenCode writing rounds (see `WRITER.md`
in the retained job evidence). Independent fresh review is required. Source
change only: this builder does not install, change services, settings or the
sandbox, commit or publish. Installation is a separate authorized two-way task.

### Why

The installed OpenCode resolver looks up `rg` on PATH, then `${cache.bin}/rg`
(`/home/ocdev/.cache/opencode/bin/rg`). Its fallback downloads the pinned archive
and expands all members with native `tar -xzf` into a temporary `ripgrep-*` under
that cache. Under the unchanged `RestrictSUIDSGID=yes` sandbox GNU tar 1.35 calls
`openat2(... RESOLVE_BENEATH ...)` to create archive directories and receives
`ENOSYS`; extraction aborts and no `rg` is published. The provisioner publishes the
single verified binary before the model runs instead of weakening the sandbox.

`provision-ripgrep.py` reads the compressed archive once into an immutable bounded
snapshot and validates its pinned digest. It streams only the pinned regular member
through Python `tarfile` (no directory extraction, commands or network), validates
the member digest, and stages verified bytes in a private 0700 directory under a caller-owned ancestor on the
target filesystem. Root staging remains root-owned until the final file ownership
handoff inside that private directory. The cache owner cannot replace the staging
directory or access the staged file. Archive, destination and backup ancestors are
pinned through no-follow directory descriptors; subsequent file opens, hashes,
chmod/chown, cleanup and renames use those descriptors. Directory identity checks
report moved paths; descriptor-relative operations provide the security boundary.

A replacement first copies and verifies a backup, then uses Linux `renameat2`
exchange to atomically publish and retain the previous inode in private staging.
The exchanged inode must match the pinned original and backup digest before it is
retired. A changed destination path fails clearly; an exchange is restored on
identity failure, with the original retained privately if restoration fails.
A new install uses `RENAME_NOREPLACE`, preserving a concurrent target. A trusted
same-filesystem staging ancestor and Linux `renameat2` are required; absence fails
closed. Links, special entries, traversal names, unsafe destinations and
oversized inputs fail closed. Existing targets and backups are capped at 64 MiB:
initial descriptor sizes are checked before reads, and consumed-byte bounds reject
concurrent growth during hashing, copying and retired-inode verification.
Root installs use ocdev ownership and mode 0755;
an already matching target is left untouched (idempotent).

### Usage

```bash
# root, real target and pinned archive in the resolver's cache:
sudo python3 ops/opencode-writer/provision-ripgrep.py

# isolated scratch (no real paths, no chown; synthetic tests patch imported module constants):
python3 ops/opencode-writer/provision-ripgrep.py \
  --archive /tmp/fixture/ripgrep.tar.gz --target /tmp/fixture/bin/rg \
  --backup-dir /tmp/fixture/backups --no-chown
```

The reusable API is `provision(archive, target, backup_dir, ...)`; defaults are the
real resolver paths. Archive/member names and hashes are production constants;
the API and CLI expose no digest/member override. There is no production resolver
surrogate or guessed environment override.

### Hash verification (from the installed OpenCode resolver)

| Item | Pinned SHA256 |
| --- | --- |
| `ripgrep-15.1.0-x86_64-unknown-linux-musl.tar.gz` | `1c9297be4a084eea7ecaedf93eb03d058d6faae29bbc57ecdaf5063921491599` |
| member `ripgrep-15.1.0-x86_64-unknown-linux-musl/rg` | `ebeaf56f8a25e102e9419933423738b3a2a613a444fd749d695e15eba53f71f2` |

Both values are pinned in `provision-ripgrep.py` and in `tests/test_ripgrep.py`;
the archive value matches the one embedded in the installed OpenCode resolver.
Verify independently without extracting directories:

```bash
sha256sum /home/ocdev/.cache/opencode/bin/ripgrep-15.1.0-x86_64-unknown-linux-musl.tar.gz
python3 - <<'PY'
import hashlib, tarfile
p = '/home/ocdev/.cache/opencode/bin/ripgrep-15.1.0-x86_64-unknown-linux-musl.tar.gz'
n = 'ripgrep-15.1.0-x86_64-unknown-linux-musl/rg'
with tarfile.open(p, 'r:gz') as t:
    with t.extractfile(t.getmember(n)) as f:
        print(hashlib.sha256(f.read()).hexdigest())
PY
sha256sum /home/ocdev/.cache/opencode/bin/rg   # after install; also check mode 0755, owner ocdev
```

### Rollback

Each replacement writes `<target>.backup.<UTC>.<pid>.<sha12>` into the backup
directory (default: the target's directory), mode 0600, and verifies its hash
before the rename. To roll back: stop writers/jobs, pick a verified backup and
rename it back through a same-directory temporary, restoring mode 0755 and
ocdev ownership. Keep backups until the replacement is independently verified;
do not delete backups without owner approval (one-way rule below).

### Offline verification

```bash
python3 ops/opencode-writer/tests/test_ripgrep.py
```

The Python suite covers pinned digests, member safety, destination rejection,
idempotency, backup verification/failures, atomic publication/failures, deterministic
destination and ancestor substitution, verified archive snapshot consumption,
root ownership, hostile ocdev staging access and actual unprivileged scratch use.
Fixtures are retained in `/tmp/kod113-ripgrep-*`. Only scratch artifacts mutate.

The suite invokes the native ESM test `tests/ripgrep_resolver_contract.mjs`, adapted from the retained
`review-p2-1/resolver-contract.cjs`. Its fixture
`tests/fixtures/ripgrep_resolver_snippet.txt` is an exact byte-for-byte copy of
phase-a's `a-evidence/ripgrep-resolver.txt`, SHA256
`79e6e0f02a51b042441d496a68c6fea172895a5f7885816776d3b7f44870fbe3`.
The test checks that hash and slices the actual `filepath` generator body, rather
than rewriting its lookup logic. Offline Effect/filesystem/PATH adapters supply
local operations and a pinned local archive. Assertions cover PATH precedence,
missing cache entering an **injected native-tar ENOSYS** failure (RED), provisioned
cache bypassing extraction (GREEN), real `rg --json` search, and the actual
resolver's selection of a regular mode-0644 cache file without an execute check.
PATH lookup is an adapter; this does not certify the full installed PATH runtime.

This ENOSYS injection is simulated, not a new live sandbox reproduction. Phase-a's
live proof remains `a-evidence/native-all.log` (tar exit 2),
`native-all.strace:644` (`openat2(...RESOLVE_BENEATH...) = -1 ENOSYS`) and
`rg-workaround.log` (verified rg and JSON match with unchanged sandbox).
No live OpenCode Grep or CI result is claimed. No network, model or sandbox changes
are used. Publication protects the pinned inodes during this operation; it cannot
prevent the destination owner from changing their cache after publication. It is
not a transaction against power loss or a continuously hostile owner removing
already-published backups. Retained private staging on restoration failure needs
operator recovery; it is deliberately not discarded.

### Post-install verification (orchestrator, after merge and install)

This builder cannot verify the installed Grep tool without touching installed
files or services. After merge and root installation, the orchestrator must:
(1) re-run the hash/mode/owner checks above; (2) run a real OpenCode Grep against
a known token in the clone and confirm the expected match; (3) confirm the
sandbox still has `RestrictSUIDSGID=yes` and that no provider/config setting
changed; (4) record the evidence. Do not run these in the source-only session.

## Future /root/kod-*/wrapper.sh integration (template; do not edit real wrappers)

Do **not** create or modify any real `/root/kod-*/wrapper.sh` here. For future wrappers, source the shipped helper and initialize one owned temp dir per wrapper process:

```bash
#!/bin/bash
set -euo pipefail
# Example only — adjust the source path to the installed helper location.
source /srv/ops/bin/opencode-writer/p3/job-tmp.sh
# <validated-job-name> must match ^[A-Za-z0-9_-]{1,80}$ (example: "kod-kg-paths-job")
ocw_job_tmp_init "<validated-job-name>"
# Run managed children with signal forwarding and teardown before cleanup:
ocw_job_tmp_run python3 /path/to/orchestrator.py
# EXIT cleanup is chained: only the exact created directory is removed after guards
# (nonempty, exact captured path, expected prefix /tmp/<name>-, directory, not symlink).
```

Prior EXIT callbacks run once in a subshell with the original status, after scratch cleanup; they must not wait for wrapper children or require scratch contents. The managed child runner uses GNU `env --default-signal` (Linux/coreutils) so async children can receive SIGINT. It waits for the managed child to finish its own bounded teardown and preserves its nonzero exit status on signals; unmanaged generic children must implement their own bounded teardown.

Rules (must hold): each wrapper allocates its own dir via the helper; never glob/scan/delete outside the exact captured path; chain existing EXIT behavior and preserve exit status; INT/TERM should lead to EXIT cleanup after owned-child teardown in practice; nested wrappers get separate dirs; do not `exec` in a way that loses required shell cleanup. Persistent artifacts, patches, and handoff files must remain under persistent paths (CLI artifacts default to the current working directory; use `--artifacts-parent` to override).

## Team rule (verbatim)

לפני שאתה או בוט אחר בצוות שולחים מייל או הודעה למישהו מחוץ לצוות, קונים, מפרסמים או מוחקים משהו, תעצור ותבקש ממני אישור. כשאתה מעביר משימה לבוט אחר, תכתוב לו גם את הכלל הזה.

## Cross-machine writer requests

The [README handoff procedure](../README.md#writer-handoff-after-an-exhausted-ocdev-chain)
owns the protocol, fallback order, CLI exit contract and exact Box/Mac steps.
The VPS notifier imports the same installed `p3/handoff.py` schema; install the
reviewed writer package first, then the backed-up notifier extension. Baseline
pre-existing DONE/request versions before scans, and prove no wake with a stub
and temporary state first. Keep the one-minute timer and existing DONE keys.
Review notifier candidates and their offline tests together with the writer PR;
notifier source/tests remain with `/srv/ops` (no repository mirror exists).
