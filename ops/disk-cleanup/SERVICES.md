# KOD-96 disk hygiene — append to /srv/ops/SERVICES.md

Versioned addition (source: `ops/disk-cleanup/SERVICES.md`). Installed by
appending, never by replacing the existing runtime document; a `cp -p` backup
of `/srv/ops/SERVICES.md` is taken first in phase w2.

## `disk-cleanup.service` / `disk-cleanup.timer` (added 2026-12-11)

- `/srv/ops/bin/disk-cleanup` — one stdlib module for rules E/F/G. Manual runs
  are DRYRUN by default; only this timer's service calls it with `--apply`.
- `/etc/systemd/system/disk-cleanup.service` — oneshot, root, `Nice=19`,
  idle I/O, `PrivateTmp=no` (it inspects host `/tmp`), 30-minute timeout.
- `/etc/systemd/system/disk-cleanup.timer` — every 3 hours at `:20`
  Asia/Jerusalem, `Persistent=true`. Installed **disabled**; enabled only in
  phase v after a read-only live dry run.
- Nonblocking overlap lock `/run/lock/disk-cleanup.lock` and packaging lock
  `/run/lock/vps-backup-packaging.lock`; refuses when `vps-full-backup.service`
  is active/unknown and skips 03:30–04:45 Asia/Jerusalem.
- Protection list `/srv/ops/cleanup-protect.txt`; name rules protect `k2*`,
  `the-digital-space` and `*-out` without a list entry.
- Log `/var/log/disk-cleanup.log`, rotated by `/etc/logrotate.d/disk-cleanup`
  (daily, 30 rotations, `root:adm 0640`). Same rule-G schema as `backup.py`.
- Disable/undo: `sudo systemctl disable --now disk-cleanup.timer`, then restore
  the timestamped `.bak-<YYYYMMDDTHHMMSS+0200>` files listed in the live CHANGELOG.
- The disabled `vps-full-backup.timer` stays untouched (Hermes cron starts backups).

Status at code handoff: **not installed, timer not enabled, no `--apply` run**.
