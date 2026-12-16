# Partial installation rollback (orchestrator)

Keep the printed backup directory, its manifest, full clone archive, source
manifest and any P2 backups. Absence of `completed.json` means the attempt did not
finish; never infer that no files changed. No rollback deletes files.

1. Pause new job submissions. Obtain the same packaging and clone exclusive locks
   as `install.sh`, using the installed launcher's `acquire_packaging_lock` then
   `flock -xn "$packaging_lock_fd"`, and the existing `/home/ocdev/.job.lock` FD.
   Check unit idle state and the Jerusalem exclusion window again. Do not stop or
   modify a different running job to force rollback.
2. Read `<backup>/manifest.json`. For each existing-file entry verify the backup
   SHA256 against `sha256` before using it. Work in reverse manifest order. Restore
   all replaced runner/supervisor siblings together while locks remain held.
3. For each existing-file entry copy its verified backup bytes into a unique
   same-directory temporary file, fsync it, restore its recorded numeric `mode`,
   `uid`, `gid`, then `os.replace` it onto the exact target and fsync the parent
   directory. Reject symlink/special targets and unsafe parents. This is the same
   publication sequence as `p3/installer.py:publish_bytes`; do not move away or
   consume the backup. Hash the resulting target and compare mode/uid/gid.
4. For an `absent: true` target, if it now exists, rename it into a private
   root-controlled quarantine directory on the **same filesystem**, recording its
   original path, current SHA256 and metadata. Use `os.replace` into a fresh
   quarantine name; do not use rm/unlink. Missing targets need no action. Retain
   newly created directories; quarantine them later only after checking no files
   needed by other operations remain. Do not delete backups or staging remnants.
5. The manifest also covers rg and `.job-state`. Before reverting recovery state,
   preserve any later work under its current P1 owner and verify the full clone
   archive. Reverting state while new edits exist can disassociate them. Never
   reset/clean the clone. Retain recovery output directories and handoff patches.
6. Restore the backed-up CHANGELOG through the same metadata-preserving atomic
   sequence, then prepend a new rollback entry with Jerusalem timestamp, operator,
   reason, source SHA, backup and quarantine paths. Keep the saved original log.
   Record every restored/quarantined target in a separate rollback manifest and
   verify all final hashes/modes/owners before releasing locks.

The procedure is explicit operator work, not an automatic deletion/cleanup
script. If replacement or rollback fails, retain private temporary files and
backups and report the exact path; avoid cleanup that could discard the only copy.
Root-controlled install directories are a prerequisite; this is not protection
against a privileged adversary concurrently rewriting the installation roots.
