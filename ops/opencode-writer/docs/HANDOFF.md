# Orchestrator handoff — PENDING

Do not install from this builder checkout. Require fresh independent review,
merge to develop, and the actual expected 40-character merge SHA. No live Box,
Mac, model, provider or installed-unit result has been produced by the builder.

On the VPS use a clean source checkout where HEAD, local develop and local
origin/develop all equal that expected merge commit. Refreshing refs, merging and
installation belong to the orchestrator's later authorization. The installer
accepts a one-parent squash merge as well as a merge commit; parent count is not
a provenance gate. It requires a clean source tree including untracked files. Ignored
files are never copied. Tracked regular source blobs are compared with the merge
objects, then a source SHA256 manifest is retained with backups.

Exact live command, only after those gates (replace the placeholder with the
reviewed merge's full SHA):

```bash
sudo bash ops/opencode-writer/install.sh <EXPECTED_DEVELOP_MERGE_SHA>
```

The installer is root-only. It reuses the installed launcher's verified packaging
lock function, upgrades that existing FD to exclusive using `flock -xn`, and takes
the existing clone lock exclusively. The shell retains both locks through its
worker, which verifies their inherited inode identities and exclusive locks.
It checks idle `ocdev-job-*` units and the inclusive 03:45–04:30 Asia/Jerusalem
window while protected, and rechecks before package replacement. Busy locks fail
closed; nothing stops a pre-existing job. `/home/ocdev/bin` must already be a real
directory owned by root or the existing ocdev account UID, without group/world
write and readable/searchable by that account. The existing VPS layout is
ocdev:ocdev 0750 for both `/home/ocdev` and `/home/ocdev/bin`; no directory ownership
or mode conversion is performed. Ancestor symlinks and unsafe root install
ancestors are rejected. Root package paths remain root controlled. The runtime bin
is pinned through a no-follow directory descriptor before backup and kept pinned
through publication; a substituted path fails closed. Existing file modes and owners are retained;
new root tools are 0755, Python/data files 0644. The sandbox entry and sibling
supervisor remain readable by ocdev. Existing rg metadata must match P2's 0755
ocdev ownership contract; a mismatch fails before provisioning.

Installed package: `/srv/ops/bin/opencode-writer/ocdev-writer` and `p3/*`, plus
P2 provisioner; runner and supervisor under `/home/ocdev/bin`; launcher/reader
under `/usr/local/bin`; sandbox library at `/usr/local/lib/ocdev-sandbox.sh`.
Every existing target, CHANGELOG, rg and job state gets a verified backup before
replacement. Backups and source manifest are under
`/srv/ops/backups/opencode-writer/<timestamp-random>/`; its path is printed before
mutation. `completed.json` distinguishes a finished installation from a partial
attempt. New targets have absent markers. Package files use private 0700 staging
on the target filesystem, with descriptor-relative no-follow opens, writes,
metadata updates and atomic rename into the pinned destination directory. Staging
stays installer-owned and inaccessible to ocdev until publication, even after the
file's ownership handoff. Staged inode, bytes and metadata are checked before
rename, with file and directory fsync. Directory substitution never redirects
writes or chown through the substituted path; if detected after rename, the
original pinned directory may contain the new file and the verified backup remains.
Failed attempts retain staging for investigation. P2's actual `provision()`
performs its own pinned verified binary installation. No extraction logic is copied.

Unknown dirty ownership or dirty handoff triggers a complete clone tar including
`.git`, outside the clone, verified member hashes, listing and archive hash. A
handoff's old patch is independently backed up and preserved. Only then is a fresh
ocdev-owned recovery output created and an atomic ocdev-owned mode-0600 `.job-state`
published. There is no clone reset or clean. Existing valid owners are left for
P1's next invocation to preserve. Keep full archives until independent patch
verification. The latest-first `/srv/ops/CHANGELOG.md` entry records Jerusalem time,
who/what/why/source/backup/undo on success; a failed attempt is diagnosed from the
printed backup path and manifest. Use [rollback](rollback.md) for a partial run.

After installation, record P2's hashes/ownership and a known-token Grep per
[operations](operations.md). Then root read-only model checks (these make the
explicitly authorized model probe requests, but never start a writer):

```bash
sudo /srv/ops/bin/opencode-writer/ocdev-writer catalog --profile ocdev
sudo /srv/ops/bin/opencode-writer/ocdev-writer probe --profile ocdev
```

For a later Box handoff, copy the portable entry and complete p3 package together
from a reviewed checkout to a new directory (example destination; do not overwrite
an existing copy without a backup). No provider/config files are copied:

```bash
ssh box 'mkdir -m 700 ~/kod-writer-reviewed'
scp -r ops/opencode-writer/ocdev-writer ops/opencode-writer/p3 box:~/kod-writer-reviewed/
# On Box, after the handoff recipient confirms OpenCode is already configured:
sh ~/kod-writer-reviewed/ocdev-writer catalog --profile box
sh ~/kod-writer-reviewed/ocdev-writer probe --profile box
```

For Mac use the same reviewed package transfer to a new directory:

```bash
ssh mac 'mkdir -m 700 ~/kod-writer-reviewed'
scp -r ops/opencode-writer/ocdev-writer ops/opencode-writer/p3 mac:~/kod-writer-reviewed/
sh ~/kod-writer-reviewed/ocdev-writer catalog --profile mac
sh ~/kod-writer-reviewed/ocdev-writer probe --profile mac
```

**Mac writes are blocked pending a user-verified interface.** Inspect the actual
`/Users/yac/Projects/opencode-zen/run-job.sh` with its owner; do not infer its
argument order. Record a local JSON contract with `verified_by` and an `argv`
array containing the exact confirmed literal arguments/placeholders. Supported
placeholders are `{prompt}` (absolute filename), `{sha}`, `{model}`, `{job}`;
arguments are passed as an argv list without a shell. No example ordering is
provided because the interface has not been seen or verified. The runner path
is fixed, and collection reads only that project's `out/latest.patch` and
`out/status-after.txt`. Confirm those paths and fresh per-task output behavior
with the owner before any live write. Supply `--mac-contract /path/to/confirmed.json`
together with the documented write arguments. A successful fixture does not
establish that the live Mac runner shares this interface or process ownership.
