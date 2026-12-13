# KOD-96 disk hygiene — prepend to /srv/ops/CHANGELOG.md

Versioned addition (source: `ops/disk-cleanup/CHANGELOG.md`). Installed by
prepending, never by replacing the existing runtime changelog; a `cp -p` backup
of `/srv/ops/CHANGELOG.md` is taken first in phase w2.

## 2026-12-13 — KOD-138 bounded descriptor ownership in tree snapshot/deletion

- **What:** `stat_tree` now reads a directory's sorted names, closes its
  descriptor, and only then recurses, so descriptor use no longer grows with
  depth. `delete_tree` still validates the complete snapshot before the first
  deletion, but reopens each parent through no-follow ancestor traversal that
  checks the snapshot device/inode at every step, instead of retaining one
  descriptor per directory. Deletion stays in reverse order with anchored,
  identity-rechecked operations; directories are identity-checked in the
  deletion phase because child removal changes their size/mtime.
- **Why:** a wide fixture (100 packages/dist) or a deep dist tree at a soft
  `RLIMIT_NOFILE` of 64 exhausted descriptors (EMFILE), failing on `dist` or
  during deep traversal. This bounds ownership without weakening the existing
  mount, symlink, parent-swap, permission or fail-closed safeguards.
- **Written by:** SubQ Savant 1.4 Free (opencode writer). **Reviewed by:**
  pending independent Codex review; not CLEAN until that review is recorded.

## 2026-12-11 — KOD-96 permanent, fail-closed disk hygiene (source written; not installed)

- **What:** added a single stdlib cleaner (`/srv/ops/bin/disk-cleanup`) with
  rules E (idle work folders, 3 days, every Git branch remotely reachable),
  F (approved caches and `/tmp` leftovers, 12 hours), and G (one Jerusalem-time
  log line per action). Added systemd service/timer, logrotate entry, protection
  list, this doc set and fixture-only tests. Removed the retired whole-QA-tree
  copy instructions from `ops/qa/README.md` and added a repository scan
  regression plus isolated gate contract tests in `test_hygiene.py`.
- **Why:** the VPS repeatedly ran out of space and the old manual cache/job
  deletions were one-off; automatic deletion must be guarded, auditable and
  never touch unpushed work, protected jobs or a verified backup. Classification:
  one-way door, approved by Aharon via Chief on 11.12.2026 10:44 for rules A–G.
- **Written by:** Hy4 flash Free (ocdev writer, QA/docs/CI chunk). Backup-space
  and staging work was written in the earlier commits of this branch.
- **Reviewed by:** pending independent review in phase w2. Do not treat this as
  CLEAN, merged or installed until that review and CI are recorded there.
- **Install paths and backups:** recorded in phase w2 after merge. Each replaced
  file gets a `.bak-<YYYYMMDDTHHMMSS+0200>` beside it via `cp -p`; the exact
  timestamp, backup paths, merge SHA, writer and reviewer are appended then,
  never invented here.
- **Undo:** `systemctl disable --now disk-cleanup.timer`, restore each listed
  `.bak-<YYYYMMDDTHHMMSS+0200>` with `cp -p`, remove the new units/logrotate/
  binary/protect file/README, then `systemctl daemon-reload`. No live deletion
  occurs from this repository.
