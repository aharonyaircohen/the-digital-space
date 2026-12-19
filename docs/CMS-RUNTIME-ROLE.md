# CMS runtime database role

## Startup enforcement modes

The runtime capability guard runs during normal non-local Payload `onInit`,
including site-seed, bootstrap and HTTP startup. By default, when
`ENFORCE_RESTRICTED_DB_ROLE` is unset or anything other than the literal string
`true`, a managed owner or privileged database connection emits a static warning
and startup proceeds. This supports Render Managed Postgres owner connections
without making role separation a bootstrap prerequisite. Values such as `TRUE`,
`1` and whitespace-padded `true` do not enable strict mode.

Set `ENFORCE_RESTRICTED_DB_ROLE=true` to require a restricted application role.
In that mode the existing capability query and typed `UnsafeCmsRuntimeError`
refusal remain: owner/elevated connections stop before site-seed writes,
bootstrap or the HTTP listener. Restricted roles pass silently in both modes.
Missing query evidence and database query failures still fail startup in both
modes; warning mode does not suppress connection or migration errors.

App/Payload no-hard-delete, retained-archive, publication/reference, immutable
media and access enforcement remain strict in both modes. The capability query,
SQL retention triggers and lifecycle audit are unchanged. Warning mode does not
provide the database privilege isolation of a restricted role: an owner can
alter or disable SQL guards. The application never repairs grants at startup.
This change does not provision live roles, alter secrets or authorize a rollout.

## Migration credentials and strict mode

`DATABASE_URL` is the application/seed/bootstrap connection.
`MIGRATION_DATABASE_URL`, when provided, is injected only into the deployment
migration child as its `DATABASE_URL` and removed before seed/bootstrap/listener.
A nonblank override wins; unset/empty/whitespace falls back to trimmed
`DATABASE_URL`. Both URLs must target the same database, host and port. Explicit
nonblank URLs must use different parsed usernames; fallback permits a shared
role. Pending DDL still requires an appropriately privileged connection.
Connection identity overrides and startup role query options are rejected;
ordinary TLS parameters remain supported. Runtime `DATABASE_URL` is required
before any mutation, including when a migration override exists.

For strict mode, provision a separate restricted runtime role and its grants out
of band. The migration owner owns content tables, byte retention, audit tables
and trigger functions. Runtime must not be a superuser, CREATEROLE, CREATEDB,
replication or BYPASSRLS role, own database/schema/tables/functions, belong to an
owner/elevated role (including NOINHERIT memberships), or have schema CREATE or
TRUNCATE capability. Keep privileged credentials in the migration process.

Grant runtime CONNECT, schema USAGE, required sequence USAGE, and ordinary
application table SELECT/INSERT/UPDATE/DELETE as needed. Exclude
cms_lifecycle_audit from all direct write grants, and article_media_bytes from
UPDATE/DELETE/TRUNCATE. Byte INSERT and SELECT remain available for retained
uploads and legacy backfill. Audit INSERT is solely through the owner-owned
SECURITY DEFINER trigger with a fixed search_path. Do not expose the audit table
as a Payload collection. Audit stores SHA-256 row hashes and restricted lifecycle
state, not public content/PII snapshots. Every SQL writer produces actor evidence;
Payload writes pin the admin ID transactionally, SQL-only writes record the
session database principal. Event UUIDs identify individual operations.
Internal Payload versions remain prunable and are not lifecycle audit evidence.
The additive migration has a no-op down; rollback switches readers, retaining
objects and evidence.

## Retained content

All reference/publication/archive writes take one transaction advisory lock.
The SQL reference predicate covers persisted hero/attachment relationships,
article assets JSON and serialized body/URLs/catalog image fields, plus page
sections and entries folded into page documents. The application uses the same
reference representations before saving, while SQL is authoritative for ordering.
Matching filenames within serialized content is intentionally conservative and
can reject an archive when a filename appears in prose. This favors retention.
Restored objects remain unlisted until a deliberate published-reference write;
SQL changes their listing state in the same transaction. Private R2 delivery
must continue through Payload access checks, with no public bucket or CDN bypass.
Previously cached/public provider objects and bucket expiration settings require
separate authorized rollout evidence; no bucket/config changes are made here.

## Verification and diagnostics

Run tests/cms-lifecycle.integration.ts then tests/cms-corrective.integration.ts
against an owned disposable database only (the scripts enforce loopback database
identity and task TMPDIR). Corrective tests explicitly enable strict mode,
create a restricted role, verify DML/DDL denial and unchanged bytes, and never
probe live data. The disposable tests/google-db-proof.mjs harness explicitly
uses strict mode for owner rejection and restricted-runtime acceptance too.
Owner connections migrate/bootstrap and run backup restoration; independently
created restricted roles run application proofs. Fixture DDL uses a separate
owner pool gated to the same loopback database. No deployed grants change.

`tests/run-staging-startup-proof.sh` exercises real migration, seed and bootstrap
entry points against a fresh owned database. Run it as an unprivileged user in a
network-isolated PostgreSQL 16 container with Node 24.22.3, the repository and
dependencies mounted, `PG_BIN` set, an owned writable `TMPDIR`, and
`--add-host=dpg-bootstrapproof-a:127.0.0.1`. It verifies strict owner rejection,
restricted-role acceptance and repeated HTTP readiness with retained rows, plus
default managed-owner startup. The final Next executable is a small controlled
HTTP listener; the separate disk/R2 smoke suite covers actual Next HTTP.
Fixtures are disposable and retained for inspection; never target deployed data.

The shared site-seed runner preserves static phase/reason diagnostics without
printing exception messages, stacks, connection strings or content. Strict mode
role rejection reports `phase=payload-init reason=unsafe-runtime`; other failures
report their phase and `reason=unavailable`. Cleanup failures stay sanitized and
fail startup. The historical PR #323 seed failure came from using a managed owner
under the formerly unconditional role guard. Default warning mode now permits
that configuration; strict-mode deployments still require role separation.
Insert-if-missing seeding remains unchanged and preserves editor drafts,
archived seed keys, versions, lifecycle audit and retained media bytes on restart.
