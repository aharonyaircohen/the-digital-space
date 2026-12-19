# Phase 1 database operational prerequisite

Migrations and runtime need separate database principals. This change does not
alter deployment secrets, provision live roles, or authorize a rollout. Existing
staging/production runtime privileges remain unverified. A separately authorized
staging rollout must establish the following before starting the application.

## Staging credentials and migration fallback

For staging, provision the restricted runtime role and its grants separately,
out of band, before starting the application. This change does **not** alter live roles,
secrets or deploys; existing staging/production runtime privileges remain
unverified. Set:

- `DATABASE_URL` to the **restricted application runtime** connection (the role
  described below). It is the only database URL the application, seed and
  bootstrap processes ever see.
- `MIGRATION_DATABASE_URL` to the **managed owner** connection (the Render
  `fromDatabase` connection string in the staging blueprints). It is used only
  by the deployment migration child, injected as that child's `DATABASE_URL`
  and removed from its environment afterwards.

The staging deployment validates both before any mutation: nonblank
`MIGRATION_DATABASE_URL` wins; unset/empty/whitespace falls back to trimmed
`DATABASE_URL`. Both must target the same database, host and port. When two
nonblank URLs are provided they must use different parsed usernames; fallback
to `DATABASE_URL` permits the shared role since it is the same connection.
The fallback does not grant DDL privileges: pending migrations still need an
appropriately privileged connection. Connection identity overrides and startup
role options in query parameters are rejected; ordinary TLS parameters remain
supported. A missing runtime URL still fails before mutations, even when an
explicit migration URL exists.

Staging startup removes `MIGRATION_DATABASE_URL` before bootstrap and the
listener, so no staging application process inherits owner credentials. The seed
uses the restricted `DATABASE_URL` and runs its normal `onInit` guard; the
separate staging migration runner disables `onInit` for DDL. Do not point the
runtime URL at the owner connection to "repair" grants, and do not relax the
guards.

This fix is scoped to staging. The production blueprint, start command and
existing production migration/privileged seed behavior are unchanged. Production
has not adopted these new environment variables or credential-removal guarantees;
its role separation and rollout configuration remain a separate prerequisite.

Run migrations through the separately privileged migration connection/process.
The migration owner owns content tables, byte retention, audit tables and trigger
functions. The runtime principal must not be a superuser, CREATEROLE, CREATEDB,
replication or BYPASSRLS role, own database/schema/tables/functions, belong to an
owner/elevated role (including NOINHERIT memberships), or have schema CREATE or
TRUNCATE capability. Do not give runtime the migration credential or owner role.
The existing deployment migration process must receive the privileged connection
separately; this PR does not configure that infrastructure. The insert-if-missing
seed process must then use the restricted runtime connection: its ordinary
Payload initialization intentionally rejects the privileged owner connection.
The current combined deployment script/secret setup is not a verified rollout
configuration for this new role boundary.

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

Non-local application startup fails closed via assertRestrictedRuntime if these
capabilities or required guards are unsafe/missing. The application does not
repair grants at startup. ENABLE ALWAYS cannot prevent an owner from disabling a
trigger; separation of ownership and runtime is the relevant security boundary.
Internal Payload versions remain prunable and are not lifecycle audit evidence.
The additive migration has a no-op down; rollback switches readers, retaining
objects and evidence.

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

Run tests/cms-lifecycle.integration.ts then tests/cms-corrective.integration.ts
against an owned disposable database only (the scripts enforce loopback database
identity and task TMPDIR). Corrective tests create a dedicated restricted runtime
role, verify DML/DDL denial and unchanged bytes, and never probe live data.
Parent-owned docs/CMS-PHASE1-QA.md and ops/qa runners cover the separate browser
acceptance step. Pixel inspection belongs to Kody/Chief after kod-cms-p1-stg.

The disposable `tests/google-db-proof.mjs` harness follows this boundary too:
owner connections migrate/bootstrap and run backup restoration; independently
created restricted roles run the application proofs. It verifies owner rejection
and runtime acceptance before each migrated proof database is used. Email-copy
failure-injection triggers use a separate owner pool only for fixture DDL, gated
to the same loopback proof database; endpoint operations keep the runtime pool.
No deployed grants or application startup checks are relaxed by this setup.
Historical preview down/up checks now run on `preview_migration_proof`, which
asserts no response rows exist. Runtime preview tests retain both skipped and
answered evidence with separate learners instead of deleting a response.

`tests/run-staging-startup-proof.sh` exercises the real staging migration, seed
and bootstrap entry points against a fresh owned database. Run it as an
unprivileged user in a network-isolated PostgreSQL 16 container with Node
24.22.3, the repository/dependencies mounted, `PG_BIN` set, an owned writable
`TMPDIR`, and `--add-host=dpg-bootstrapproof-a:127.0.0.1`. It verifies owner
rejection, restricted-role acceptance and HTTP readiness after real bootstrap.
Only the final Next executable is replaced by a small HTTP listener that checks
its environment; the ordinary disk/R2 smoke suite separately covers Next HTTP.
The script creates only disposable fixtures, disables email sending, retains
fixture files for inspection and stops its own processes. It must never target
a deployed database or use live credentials.

### Diagnosing a post-migration seed failure

Successful owner migrations do not prove that the application credential is safe.
With no migration override, the fallback intentionally permits migrations using
`DATABASE_URL`; an owner connection still fails the staging seed's normal
`onInit` guard. The seed now reports
`phase=payload-init reason=unsafe-runtime` for that rejection. Other errors
report only their startup phase and `reason=unavailable`, with no exception
messages, stacks, connection strings or content. Cleanup failures also remain
sanitized and fail startup.

For the failed staging deploy after PR #322, read-only Render configuration
inspection confirmed that `DATABASE_URL` matched the managed owner credential
and `MIGRATION_DATABASE_URL` was absent. This is a role-configuration prerequisite,
not an insert-if-missing defect. Provision the restricted runtime role and its
grants out of band, set `DATABASE_URL` to that role, and retain the managed owner
connection only in `MIGRATION_DATABASE_URL`. This change does not provision roles,
change live configuration or deploy; those prerequisites must be completed before
a subsequent authorized startup. Never skip `onInit` or weaken retained-content
guards to make an owner connection start.

The startup proof now also checks the actual shared runner rejects owner
credentials, then starts twice with the restricted runtime against the same
migrated database. Before restarting it retains an archived journey seed key and
an edited draft page, and compares every public table afterwards, including
versions, lifecycle audit and retained media bytes. The final listener remains
a test substitute; the disk/R2 smoke suite covers the real Next listener.
