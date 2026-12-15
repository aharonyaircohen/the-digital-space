# VPS full-backup workflow (versioned source)

This directory holds the versioned copies of the installed VPS backup workflow.
The baseline import commit `fd267f3` captured the installed files unchanged;
`BASELINE.json` records each source path, its exact SHA-256, mode, uid and gid
(no personal data). The installed workflow directory `/srv/vps-backups/workflow`
is not a Git repo, so install with the same-name mapping below.

## Install map (apply only from a reviewed, merged commit)

| Repository file | Installed path | Mode |
| --- | --- | --- |
| `backup.py` | `/srv/vps-backups/workflow/backup.py` | 0600 |
| `runner.py` | `/srv/vps-backups/workflow/runner.py` | 0700 |
| `test_backup.py` | `/srv/vps-backups/workflow/test_backup.py` | 0600 |
| `test_runner.py` | `/srv/vps-backups/workflow/test_runner.py` | 0600 |
| `test_preflight_status.py` | `/srv/vps-backups/workflow/test_preflight_status.py` | 0600 |
| `test_path_overrides.py` | `/srv/vps-backups/workflow/test_path_overrides.py` | 0600 |
| `test_systemd_runner.py` | `/srv/vps-backups/workflow/test_systemd_runner.py` | 0600 |
| `test_clone_hostname.py` | `/srv/vps-backups/workflow/test_clone_hostname.py` | 0600 |
| `backup-pull-gate.sh` | `/srv/ops/bin/backup-pull-gate.sh` | 0750 |
| `test-backup-gate-window.sh` | `/srv/ops/tests/test-backup-gate-window.sh` | 0750 |

`test_hygiene.py` is repository-only: its full-tree scan is a CI/developer
regression and is not installed to `/srv`. The gate script and its window
regression are **snapshots for verification only**.
They are intentionally byte-identical to the baseline and are never changed by
this work. Install with `cp -p`, keep a timestamped `.bak-<YYYYMMDDTHHMMSS+0200>`
beside every replaced file, preserve owner/mode and verify installed SHA-256
against the merged tree. Do not run a live backup, `--apply` or timer changes
from this repository.

## A — the VPS keeps no backup copies

`backup.py` preserves every completed tar pending a verified Mac pull
(`preserve_pending_tars`). The restricted gate's `delete` after the trusted Mac
checksum check is the sole completed-tar deletion path. This avoids a retention
race where the gate removes a replacement while the workflow prunes older
archives. Corrupt/unregistered/mismatched archives and all historical metadata
remain untouched. The Mac-side `pull.py`/`backup-pull-gate.sh`
protocol owns checksum-verified pull and the `delete` confirmation; the gate
does not attest a remote checksum itself and is not modified here. A refused or
unconfirmed VPS delete leaves the tar in place. Tests use scratch fixtures and
an isolated fixture copy of the gate; no live Mac, SSH or `/srv` data is touched.

## B — one shared space rule at both sites

`space_requirement()` selects the newest **valid** successful sidecar
(`/srv/vps-backups/metadata/vps-full-*.tar.json`) by the timestamp embedded in
its name, never by filesystem mtime. It requires a regular non-symlink sidecar
whose name matches `filename`, status `success` and a strictly positive integer
`bytes` (booleans rejected). Corrupt or invalid sidecars are skipped; after the
Mac deletes a tar its metadata still sizes the next backup.

`space_report()` is used by both `space_preflight()` (read-only mode, rc10 for
insufficient) and the in-flow guard before any quiescence:

```
required = 2 * last_tar_bytes + 10 GiB      when a valid sidecar exists
required = occupied_disk_bytes              otherwise (strict occupied fallback)
```

Both `space-preflight.json` and `meta/space-check.json` report `basis`,
`last_tar_name`, `last_tar_bytes`, `estimated_peak`, `headroom`, `free_bytes`,
`occupied_disk_bytes`, `required_bytes` and `sufficient`. `runner.py` validates
the same formula/fallback (rejecting inconsistent JSON, bool/non-integer byte
counts and unknown bases) while preserving every extra field and the rc10
`skipped_insufficient_space` semantics.

### Fast admission and completion monitoring (KOD-150)

The read-only `space-preflight` first selects a valid successful sidecar. When
one exists, it uses `shutil.disk_usage(BASE)` and the existing formula without
Docker, containerd, findmnt or a filesystem walk. `occupied_disk_bytes` is then
diagnostic filesystem-used space (`occupied_basis=filesystem-used`); it does
not determine the sidecar threshold. If no valid sidecar exists, the established
mount classification and allocated-block scan remain the strict fallback
(`occupied_basis=manifest-blocks`). That fallback can still time out under I/O
pressure. `timings_seconds` records metadata, measurement and total durations.
The in-flow mount/manifest validation and space guard remain unchanged, before
quiescence. No space threshold, cleanup or retention policy changes here.

Hermes' submission status does not represent completion. Each runner invocation
has a UUID and a private record at `runner-results/<invocation>.json`, retained
across subsequent runs, plus the compatible `runner-result.json` latest record.
Running records are updated atomically; terminal records include `finished_at`
and `exit_code`. Each terminal path also prints one JSON completion event to
stdout, captured by the service's systemd journal. It distinguishes `success`,
`skipped_insufficient_space`, `preflight_timeout`, `preflight_error`, `timeout`
(last backup attempt exceeded its limit), `recovery_failed`, `failed`,
`terminated`, and `runner_error`. Retry/recovery limits remain unchanged. A
successful retry reports final success and retains the earlier attempt details.

Operators and monitoring consumers can read the outcome without launching work:

```
python3 /srv/vps-backups/workflow/runner.py status
python3 /srv/vps-backups/workflow/runner.py status --invocation <runner-UUID>
```

Use the runner UUID from the completion event to correlate an exact run. Exit
codes are 0 for fresh completed success (including successful final attempt and
recovery), 1 for a completed failure/skip/timeout, 2 for running, and 3 for missing,
invalid or stale evidence. The default freshness limit is 26 hours;
`--max-age <positive-seconds>` also applies to historical queries. Old installed
records without a completion timestamp/exit code fail validation rather than
claiming success. This command only reads files; it never invokes systemd,
recovery, backup, a timer, Hermes, a packaging lock or an outbound notifier.
No new scheduled job or notification recipient is installed. Existing Hermes
submission `last_status` is unchanged; consume the journal event or this status
command for the actual outcome. History is small JSON only; retention is outside
this change and no existing records are removed.

## D — failed/killed attempts clean only their own stage

`state['attempt']` persists the exact stamp/name/stage/root identity before any
work. One guarded mechanism, `cleanup_attempt_stage()`, handles normal failure,
killed/timeout recovery (`backup.py recover`) and success. It removes only a
direct-child `staging-<stamp>` whose marker is a root-owned regular
non-symlink file with matching `workflow` **and** `stamp`, plus that same stamp's
regular `.partial`/`.failed` files. It rejects symlinked roots/markers, device
crossings and inspection errors, retains failure diagnostics under
`WF/attempt-<stamp>-diagnostics/`, and never scans unrelated data or touches a
tar or metadata. The recovery CLI takes the workflow lock nonblocking so it
cannot race an active backup; packaging exclusion is held during cleanup.

The ownership guard is exercised with a UID that is never the fixture owner:
`StagingCleanupTests.test_wrong_stamp_marker_symlink_and_nonroot_are_refused`
tries both the root UID and a non-root UID, excluding only the real process
owner. That keeps the test meaningful whether the suite runs as root or not;
passing the root UID is not used as a proxy for "wrong owner".

Cleanup actions use this module's stdlib rule-G logger — **no import of the
later disk-cleanup module**:

```
<Asia/Jerusalem ISO timestamp> [DRYRUN] <rule> <path> size=<bytes|unknown> <reason>
```

Lines append to `/var/log/disk-cleanup.log` (override with `DISK_CLEANUP_LOG`
for fixtures); dry-run lines carry `DRYRUN` and also go to stdout. The separate
disk-cleanup module must emit the identical schema.

## C — the QA tool keeps no copies of itself

`ops/qa/README.md` no longer contains a whole-QA-tree copy recipe or a snapshot
directory name; both install procedures copy only the named source files into
the existing `/srv/ops/qa` package and roll back from the reviewed Git commit.
`ops/qa` sources stay in Git; no runtime dependencies or installed tree are
copied. `test_hygiene.py::QaFullTreeCopyScanTests` scans repository
operational-instruction files and fails if the retired mechanism reappears
(the prohibited tokens are assembled from fragments so the regression cannot
match its own source); a companion check proves the detector is not vacuous.

The same file carries `VpsGateContractTests`. It reads the unchanged gate
snapshot and rewrites `DOWNLOADS`, `METADATA`, the log path and the backup-window
clock **only inside a scratch fixture**, pinning the clock to a permitted time
(`FIXTURE_HM`, default `1000`). It covers `list`, `sha256`, `send`, `delete`,
an in-window refusal and an already-absent delete, and asserts a refused delete
preserves the tar. No live `/srv`, SSH, Mac or network path is used, and the
gate snapshot itself stays byte-identical to the baseline.

## Tests

Run from the repository root with scratch fixtures only (never the real backup
flow or `/srv` data):

```
PYTHONDONTWRITEBYTECODE=1 TMPDIR=<job-owned-fixtures> \
  python3 -m unittest discover -s ops/vps-backup-workflow -p 'test_*.py'
bash ops/vps-backup-workflow/test-backup-gate-window.sh \
  ops/vps-backup-workflow/backup-pull-gate.sh
```

The discover pattern includes `test_hygiene.py`, so the QA copy scan and the
isolated gate contract tests run with the rest of the fixture suite. Keep the
gate regression at 28/28 and the gate snapshot byte-identical to the baseline.

One pre-existing environment-dependent case,
`test_backup.SQLiteCopyTests.test_real_paused_wal_writer_discovery_copy_and_recovery`,
reads a live `/proc/<pid>/fd` entry and is the only test quarantined in CI, by
that exact ID with an explanatory note. Every other discovered test is
enforced; a new failure is never tolerated. In a local sandbox without root,
npm or Git commit permission, other pre-existing environment tests
(packaging-lock root check, npm PATH, real Git fixtures) can error before any
of the new logic runs; they are unchanged from the baseline and are not part
of the CI quarantine. CI runs the suite as root with a synthetic Git author /
committer identity so those baseline environment requirements are met without
any live install or `/srv` access.

This repository holds source and fixtures only: no live install, cleanup
`--apply`, backup run, timer change or message is performed here. The
disk-cleanup module, its units, docs and CI workflow are documented under
`ops/disk-cleanup/` and `.github/workflows/disk-cleanup.yml`.

Interrupted diagnostic retention is retryable: recovery creates an exclusive
`attempt-<stamp>-diagnostics-retryN` directory when a prior root-owned regular
diagnostic directory exists. Existing evidence is retained. Symlinked,
non-owned or mounted destinations refuse cleanup.

During backup quiescence, reporting-channel uses the existing sender's
`--backup-ping` mode. It loads only the reporting ping configuration and reuses
`ping_healthchecks`; normal runs retain the Codex and deep-health checks.
A synchronous success ping must succeed before its timer is stopped. The
workflow then drains any already-running sender and sends another success ping
to supersede an in-flight failure before other services stop.

An in-process thread repeats the ping every 600 seconds, retrying failed
deliveries every 60 seconds. Each invocation is bounded to 25 seconds, closes
inherited file descriptors (including the packaging lock), and discards output.
It takes no locks and writes no per-ping state or logs. Early service recovery
defers reporting-channel restoration and keeps crash recovery pending. The
helper therefore continues through final archive packaging and failure cleanup.
The worker's `finally` performs full recovery, joining the helper before
restoring reporting-channel; nested cleanup joins it even if recovery raises.
On forced termination, the existing service `KillMode=control-group`
and `ExecStopPost` recovery kill the worker's threads/children and restore timers.
No additional timer, unit, Healthchecks setting, or backup-pull check is changed.

Run `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s ops/vps-backup-workflow
-p test_reporting_channel.py`. The tests simulate 70 minutes, including 20-second
deliveries and one transport failure: maximum successful-ping gap is 700 seconds
against 900-second grace (620 seconds with healthy delivery). Real shortened
worker fixtures exercise success, failure, runner timeout, and recovery failure
without starting a backup or accessing secrets/network. Sustained network failure,
live Healthchecks status, and a complete live backup/service timeout remain
operational verification items. Fixture evidence is retained under `TMPDIR`.
