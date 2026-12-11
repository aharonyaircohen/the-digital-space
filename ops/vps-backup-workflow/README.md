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
| `test_path_overrides.py` | `/srv/vps-backups/workflow/test_path_overrides.py` | 0600 |
| `test_systemd_runner.py` | `/srv/vps-backups/workflow/test_systemd_runner.py` | 0600 |
| `test_clone_hostname.py` | `/srv/vps-backups/workflow/test_clone_hostname.py` | 0600 |
| `backup-pull-gate.sh` | `/srv/ops/bin/backup-pull-gate.sh` | 0750 |
| `test-backup-gate-window.sh` | `/srv/ops/tests/test-backup-gate-window.sh` | 0750 |

The gate script and its window regression are **snapshots for verification only**.
They are intentionally byte-identical to the baseline and are never changed by
this work. Install with `cp -p`, keep a timestamped `.bak-<YYYYMMDDTHHMMSS+0200>`
beside every replaced file, preserve owner/mode and verify installed SHA-256
against the merged tree. Do not run a live backup, `--apply` or timer changes
from this repository.

## A — the VPS keeps no backup copies

`backup.py` never deletes a tar that is not covered by a strictly newer,
fully verified registered replacement from a successful publication
(`prune_superseded_tars`). Sidecars with corrupt JSON, wrong filename/status,
wrong size or wrong digest are skipped and their metadata stays intact —
deleting metadata is a hard limit. The Mac-side `pull.py`/`backup-pull-gate.sh`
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

Cleanup actions use this module's stdlib rule-G logger — **no import of the
later disk-cleanup module**:

```
<Asia/Jerusalem ISO timestamp> [DRYRUN] <rule> <path> size=<bytes|unknown> <reason>
```

Lines append to `/var/log/disk-cleanup.log` (override with `DISK_CLEANUP_LOG`
for fixtures); dry-run lines carry `DRYRUN` and also go to stdout. The separate
disk-cleanup module must emit the identical schema.

## Tests

Run from the repository root with scratch fixtures only (never the real backup
flow or `/srv` data):

```
PYTHONDONTWRITEBYTECODE=1 TMPDIR=<job-owned-fixtures> \
  python3 -m unittest discover -s ops/vps-backup-workflow -p 'test_*.py'
bash ops/vps-backup-workflow/test-backup-gate-window.sh \
  ops/vps-backup-workflow/backup-pull-gate.sh
```

The gate regression must remain 28/28. In a sandbox without root, npm or Git
commit permission, pre-existing environment tests (packaging-lock root check,
npm PATH, real Git fixtures, one `/proc` fd WAL-discovery case) error before any
of the new logic runs; they are unchanged from the baseline. This chunk covers
A/B/D only: the disk-cleanup module, QA docs and CI are separate later chunks.
