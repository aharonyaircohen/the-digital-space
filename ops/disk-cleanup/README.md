# KOD-96 VPS disk hygiene (`disk-cleanup`)

One standard-library Python module plus its systemd units, logrotate entry and
protection list. It implements rules **E** (idle work folders), **F** (caches
and `/tmp` leftovers) and **G** (one log line per action) from the KOD-96
brief. This directory is versioned source only: **no install, `--apply`, timer
enable, backup run or service change is performed from this repository.**

## Behaviour

- Manual runs are **DRYRUN by default**; `--apply` is required to delete and is
  reserved for the timer (`disk-cleanup.service` is the only apply caller).
  `--dry-run` is the explicit synonym of the default.
- Production roots and patterns are fixed constants in the module. The CLI
  accepts no path, no "root" and no command override; fixtures inject a `Config`.
- Global guards, all fail-closed: nonblocking own overlap lock
  (`/run/lock/disk-cleanup.lock`), nonblocking packaging lock
  (`/run/lock/vps-backup-packaging.lock`), `vps-full-backup.service` must be
  inactive (unknown/error refuses), and the Asia/Jerusalem 03:30–04:45 window
  is skipped. An inconclusive inspection or a state change before deletion
  refuses the action and logs the refusal.
- Rule E considers only immediate `/srv/codex/projects` children named `*-work`
  or `kod-*` that contain at least one Git repo. Every local branch tip must be
  reachable from a ref actually fetched from a validated GitHub HTTPS remote in
  that run; dirty/stash/submodule/external worktree/unsafe metadata/process use
  all block. Inactivity is 3 full days measured from HEAD/index/log trees and
  tracked non-ignored files before any `git status`/fetch can refresh mtimes.
- Rule F considers only the approved apt, npm, pip and uv caches and top-level
  `/tmp` entries matching `kod-*`, `tmp.*`, `node-compile-cache`, `u2-*`,
  `q2c-*`, `kod113*`. Minimum age 12 hours, no mount crossing, no following
  symlinks, symlinks unlinked as links, `lsof`/`fuser`/`/proc` inspection
  errors treated as unsafe. Apt clean and docker builder prune (`until=12h`)
  are apply-only commands with an exact, non-expanding scope.
- Rule G appends `<Asia/Jerusalem ISO stamp> [DRYRUN ]<rule> <path>
  size=<bytes|unknown> <reason>` to `/var/log/disk-cleanup.log`; a dry run
  prints the identical line to stdout. `backup.py::cleanup_log_line` emits the
  same schema. `/etc/logrotate.d/disk-cleanup` rotates the log daily (30 kept).

Protected without needing a list entry: any name containing `k2` (case
insensitive), the exact `the-digital-space`, anything ending in `-out`, and
non-git folders. Additional named/job protections live in
`cleanup-protect.txt`.

## Install map (apply only from a reviewed, merged commit)

| Repository file | Installed path | Owner:mode |
| --- | --- | --- |
| `disk-cleanup` | `/srv/ops/bin/disk-cleanup` | `root:root 0750` |
| `disk-cleanup.service` | `/etc/systemd/system/disk-cleanup.service` | `root:root 0644` |
| `disk-cleanup.timer` | `/etc/systemd/system/disk-cleanup.timer` | `root:root 0644` |
| `disk-cleanup.logrotate` | `/etc/logrotate.d/disk-cleanup` | `root:root 0644` |
| `cleanup-protect.txt` | `/srv/ops/cleanup-protect.txt` | `root:root 0600` |
| `README.md` | `/srv/ops/cleanup-README.md` | `root:root 0644` |
| `SERVICES.md` | appended to `/srv/ops/SERVICES.md` | preserve existing |
| `CHANGELOG.md` | prepended to `/srv/ops/CHANGELOG.md` | preserve existing |

`test_disk_cleanup.py` is a repository-only fixture suite; it is not installed.
The backup-pull gate, its window regression and `BASELINE.json` are untouched
snapshots and are not installed or modified by this work. Keep the disabled
`vps-full-backup.timer` untouched: the Hermes cron starts backups.

## Exact install commands (owner-run, after merge; not run by this repo)

From the repository root, with `TS` fixed once for all files in the rollout:

```bash
set -euo pipefail
umask 077
# Hold existing workflow/runner and packaging exclusion for all replacements.
exec 9>>/srv/vps-backups/workflow/runner.lock
flock -n -x 9
exec 8>>/srv/vps-backups/workflow/lock
flock -n -x 8
exec 7>>/run/lock/vps-backup-packaging.lock
flock -n -x 7
[[ $(systemctl is-active vps-full-backup.service || :) == inactive ]]
TS="$(TZ=Asia/Jerusalem date +%Y%m%dT%H%M%S%z)"   # e.g. 20261211T120000+0200
backup_installed() {
  local src="$1" dest="$2" mode="$3"
  if [[ -e "$dest" || -L "$dest" ]]; then
    cp -p "$dest" "${dest}.bak-${TS}"
    printf 'backup: %s.bak-%s\n' "$dest" "$TS"
  fi
  cp -p "$src" "$dest"
  if [[ -f "${dest}.bak-${TS}" ]]; then
    chown --reference="${dest}.bak-${TS}" "$dest"
    chmod --reference="${dest}.bak-${TS}" "$dest"
  else
    chown root:root "$dest"
    chmod "$mode" "$dest"
  fi
  cmp -s "$src" "$dest"
  printf '%s  %s\n' "$(sha256sum "$src" | cut -d' ' -f1)" "$dest"
}
backup_installed ops/disk-cleanup/disk-cleanup        /srv/ops/bin/disk-cleanup             0750
backup_installed ops/disk-cleanup/disk-cleanup.service /etc/systemd/system/disk-cleanup.service 0644
backup_installed ops/disk-cleanup/disk-cleanup.timer   /etc/systemd/system/disk-cleanup.timer   0644
backup_installed ops/disk-cleanup/disk-cleanup.logrotate /etc/logrotate.d/disk-cleanup          0644
backup_installed ops/disk-cleanup/cleanup-protect.txt  /srv/ops/cleanup-protect.txt           0600
backup_installed ops/disk-cleanup/README.md            /srv/ops/cleanup-README.md             0644
# Append/prepend the versioned docs without replacing existing runtime files.
cp -p /srv/ops/SERVICES.md  "/srv/ops/SERVICES.md.bak-${TS}"
cp -p /srv/ops/CHANGELOG.md "/srv/ops/CHANGELOG.md.bak-${TS}"
cat ops/disk-cleanup/SERVICES.md >> /srv/ops/SERVICES.md
cat ops/disk-cleanup/CHANGELOG.md >> /srv/ops/CHANGELOG.md
systemctl daemon-reload
```

`cmp -s` and the printed SHA-256 verify each installed file equals the merged
repository source before any timer change. The `.bak-<YYYYMMDDTHHMMSS+0200>`
files are the rollback points;
record their exact paths in the live `CHANGELOG.md` in phase w2 with the real
writer, reviewer, merge SHA and timestamp (never invent placeholders).

## Run, disable and undo

```bash
sudo /srv/ops/bin/disk-cleanup            # dry run, prints DRYRUN lines
sudo /srv/ops/bin/disk-cleanup --dry-run   # explicit dry run
sudo /srv/ops/bin/disk-cleanup --apply     # ONLY called by disk-cleanup.service
systemctl status disk-cleanup.timer
systemctl list-timers disk-cleanup.timer
# Disable without deleting anything:
sudo systemctl disable --now disk-cleanup.timer
# Undo an install (restore each timestamped backup beside its target):
sudo cp -p /srv/ops/bin/disk-cleanup.bak-<TS> /srv/ops/bin/disk-cleanup
# Restore every other replaced file from its recorded timestamped cp -p backup.
# Retain newly introduced files while the timer is disabled; their presence is inert.
sudo systemctl daemon-reload
```

The timer fires every 3 hours at `:20` Asia/Jerusalem (00:20, 03:20, … 21:20),
deliberately outside the 03:30–04:45 backup window; `Persistent=true`, oneshot
root service, `Nice=19` and idle I/O. It stays **disabled** at install and is
enabled only in phase v after a read-only live dry run.

## Tests (fixtures only, no network or live `/srv`)

```
PYTHONDONTWRITEBYTECODE=1 TMPDIR=<job-owned-fixtures> \
  python3 -m unittest discover -s ops/disk-cleanup -p 'test_disk_cleanup.py'
```

Fixtures use scratch trees, fake `systemctl`/`lsof`/`fuser`/`git` fetch/docker/
apt runners and disposable local Git repositories; no fixture SQLite or
worktree debris is written outside the job directory.

Safety implementation: mountinfo rejects bind mounts even on the same device;
anchored directory descriptors and O_NOFOLLOW prevent parent-symlink traversal.
Inspection rejects unsupported repository configuration before Git commands;
Git control environment variables are scrubbed. Every validated GitHub remote
is fetched into isolated temporary namespaces, using only the fixed approved
`gh auth git-credential` helper. A failed fetch refuses cleanup. Pre-fetch state
and activity are compared again before deletion. Missing/symlinked protection
files refuse cleanup. Logging intent is durable before each apply action;
service/time guards are checked again for each action. Unknown inspections are
refused. These conservative checks can retain otherwise clean folders.

Tracked files marked `skip-worktree` or `assume-unchanged` refuse rule E because
porcelain can hide unpublished changes behind those index flags.
