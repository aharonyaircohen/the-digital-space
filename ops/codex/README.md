# fin-email-audit

Standalone final email audit for delivery artifacts. It scans UTF-8 text files
and directories for email addresses, masks every address in its evidence and
blocks only on unmasked addresses outside the configured test-domain policy.

- Standard library only, Node CommonJS (`node >= 24`), no network, no secrets,
  no cron or service dependency.
- Inputs are strictly read-only: nothing is rewritten, moved or deleted.
- An output symlink or an existing output with hardlink aliases is refused before scanning or writing.
- Already masked tokens (`xx***@domain`) are not counted as unmasked.
- Two discovered patterns are not addresses: a package version token whose
  entire domain is numeric dotted labels (`name@1.2.3`) and a bare
  `@users.noreply.github.com` suffix with no local part (only quote delimiters
  may precede the at sign). They are counted in `ignoredNonAddress` and never
  block. A local part at that domain is still an address and still blocks.
- A missing, unreadable or invalid config, or any incomplete scan, fails closed.

## Config

`test-email-domains.txt` is the single policy file. One entry per line:

```
# comments and blank lines are ignored
# exact entries match only the named domain
example.com
example.org
example.net
# wildcards match nested subdomains (a.test, a.b.test)
*.test
*.invalid
```

Matching is case-insensitive. Exact entries match only that complete domain;
wildcard entries match on label boundaries, never an arbitrary substring.
There is no implicit allowlist: `mail.grokbot.com` is not a test domain.

Chief decision 13.12.2026 20:05: synthetic addresses in configured test domains
do not block a completed scan; only an unmasked address in another domain does.

## Usage

```
fin-email-audit [--config FILE] [--output FILE] [--] INPUT...
```

- `--config FILE` policy file (default `/srv/ops/codex/test-email-domains.txt`)
- `--output FILE` JSON report (default `evidence/fin-email-audit.json` in cwd)
- `--help` static usage
- `--` treats every following argument as a literal input path

Example (all addresses in this document are shown masked):

```
fin-email-audit --config ops/codex/test-email-domains.txt \
  --output evidence/fin-email-audit.json \
  delivery/ evidence/review.log
```

Directories are traversed recursively in sorted order; symlinks and special
files are refused, duplicate files are scanned once by file identity, and the
designated output report is excluded from its own scan. Invalid UTF-8 and binary
inputs are errors, not silently skipped.

## Report

`schemaVersion: 1` with deterministic ordering:

| field | meaning |
| --- | --- |
| `passed` | no operational error and no blocking occurrence |
| `scannedFiles` | unique input files scanned |
| `unmaskedEmailOccurrences` | `ignoredTestDomain + blockingNonTestDomain` |
| `ignoredTestDomain` | unmasked occurrences inside the test-domain policy |
| `blockingNonTestDomain` | unmasked occurrences outside it |
| `ignoredNonAddress` | discovered tokens that are not addresses (numeric package versions, bare noreply suffix); never blocking and not part of `unmaskedEmailOccurrences` |
| `alreadyMasked` | tokens already in `xx***@domain` form |
| `findings[]` | masked `path`, 1-based `line`, `maskedAddress`, `classification` |
| `errors[]` | fixed `code`, optionally a masked `path`; never raw exception text |

Every address is masked as the first two local characters (fewer for a shorter
local part), `***`, then `@domain`; this includes ignored test-domain addresses,
system sender/reply-to addresses and paths that contain an address.

## Exit codes

- `0` completed scan, `passed: true`
- `1` completed scan with unmasked non-test-domain occurrences, `passed: false`
- `2` usage/config/input/output failure, `passed: false` when a report was written
  (a collision with an input or the config is refused without writing)

## Install (VPS)

Same layout as other ops tools:

| target | owner:group | mode |
| --- | --- | --- |
| `/srv/ops/bin/fin-email-audit` (from `fin-email-audit.cjs`) | `root:root` | `0750` |
| `/srv/ops/codex/test-email-domains.txt` | `root:root` | `0640` |
| `/srv/ops/codex` (directory, only if absent) | `root:root` | `0750` |

Record the previous state (absence, or SHA256/owner/mode) before installing and
verify the installed SHA256 equals the merged repository file. No backup copies.

Manual rollback (only with approval, never automatic): if the target was absent
before, request approval before removing the installed files; otherwise restore
the recorded prior source with its recorded hash, owner and mode. Keep the
recorded `/srv/ops/CHANGELOG.md` entry as the audit trail.

## Tests

`tests/fin-email-audit.test.mjs` runs under the repository's `test:unit` glob:

```
node --test tests/fin-email-audit.test.mjs
```

It uses synthetic fixtures only, exercises the real executable with timeouts,
and asserts masked-only evidence, policy boundaries, fail-closed behavior,
output collision safeguards and unchanged input bytes.
