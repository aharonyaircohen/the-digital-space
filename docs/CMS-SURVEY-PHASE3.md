# Survey Phase 3

The existing course survey service remains the compatibility adapter for gating,
comparison reports and legacy event keys. Generic course/lesson/standalone
placements use `surveys/runtime.ts`; they never emit those event keys. Generic
routes fail closed unless migration state is independent with epoch >= 1. This
PR does not authorize or execute live cutover.

Admin: create a Survey, create a revision with valid question JSON, save a draft,
then set status to `published`. The hook generates stable missing question IDs,
raw evidence and schema hash; publication, current revision and audit share the
Payload transaction. Published revisions cannot be edited. Use **Fork revision**
to create a new draft. Course/Lesson **Survey assignments** reverse relationship
pickers create/edit the existing placement rows. Select a published revision from
that survey. Lesson selection is filtered by course; the SQL trigger verifies it.
`authenticated` audience is required for standalone placements. Assignments
cannot delete retained evidence. Legacy placements remain protected while the
rollback mirror is available; this PR does not disable that protection.

GET `/admin/api/survey-placement?assignment=ID` reads a scoped form and the
session learner's own original response. POST `/admin/api/survey-placement-submit`
requires same-origin JSON `{assignment,version,answers,skip}`. Forms carry
assignment ID + pinned revision ID + schema hash, checked even for skips.
Rebind and submission share the global fence; replay never overwrites evidence.
The generic standalone route is `/surveys/SLUG`; lesson placements appear on
text lessons and the selected video lesson. Existing publication/preview and
schedule policies still apply. Preview evidence is excluded from default reports.

Admin report/detail: `/admin/api/survey-responses-report`, with optional
`survey`, `revision`, `assignment`, `course`, `lesson`, `response`, `stage`, `from`,
`to`, `preview` filters and keyset `cursor`. Default and explicit `preview=false` exclude preview and test
users. Course skip-only former enrollees are excluded using existing eligibility.
This evidence report does not compare or aggregate questions by their label;
normalized question IDs and explicit comparison keys accompany immutable answers.
The existing legacy comparison report retains its historical pairing behavior.
Add `export=csv` for RFC4180 output, 200 responses per page, maximum 10,000
responses per request (also declared by `X-Export-Response-Limit`), one row per question. Use filtered/date ranges for larger
exports. Every export audits actor/filter/count/start/completion, bounds or
cancellation. PII is uncached and is never written to application logs.

## Internal staging parity (read only)

From the existing Render **application service shell**, where `DATABASE_URL`
already contains the internal Postgres hostname (a bare `dpg-...` DNS name):

```sh
node surveys/parity-readonly.mjs --manifest
```

Do not print or paste the URL. Do not change the external database IP allowlist.
Do not use the external hostname or a local tunnel. The CLI imports `Pool` from
`pg` and only `parity`/`dryRun` from Phase 2, without bootstrapping Payload.
It accepts only the Render internal path (or explicitly enabled disposable test
DBs), uses a single bounded repeatable-read READ ONLY transaction, connection,
lock, statement and idle transaction timeouts, and emits aggregate counts,
state, catalog health and an optional manifest digest. No raw manifests, answers,
identities or database errors are printed. Exit 0 means verified; exit 1 means
configuration, missing/disabled catalog guards, unmatched/changed evidence, or
unavailable DB. A pre-backfill database can correctly fail parity. No invocation
performs backfill, migrations, cutover or rollback. No live DB was used here.

Run `bash tests/run-cms-survey-phase3.sh` with the same isolated PostgreSQL 16 /
Node 24 environment used by the Phase 2 runner. CI runs both independently.
The runtime proof creates standalone and lesson fixtures with example.test
identities, exercises actual Payload hooks and database guards, and verifies CLI
success and failure exits. Browser acceptance steps are in
`ops/qa/cms-phase3-acceptance.md` and require disposable fixtures; installation
into the VPS QA runner belongs to the coordinating reviewer.

Learner placement reads use an explicit SQL projection and a constructed DTO;
archive notes/actors, internal keys and migration provenance are never form data.
Mutation JSON must be an object (null, arrays and scalar JSON return 400).
Server-owned revision evidence remains required in the schema and is normalized
before validation, then computed under the authoring transaction fence. Survey
current-revision pointers are preserved from the authoritative SQL row on saves,
including when a Payload draft snapshot predates publication. Archive actors and
legacy provenance are server-owned. Authoring/fork audits include an operation
UUID, actor, old/new revision references and schema hashes; streaming export
states share one operation UUID. Same-DB restart tests enforce required evidence
and retain the existing text storage types.

Assignment placement identity (survey, target, course, lesson, standalone slug,
stage and key) is immutable from creation; moving it requires a new placement.
Revision rebinding, scheduling, required/enabled and archive changes remain allowed.

Generic learner reads also require a published Survey identity; a published
revision and enabled assignment never expose a draft or archived identity.

Admin counts use a filtered total from the first report page, independent of the
200-response page size. Survey draft editors project the authoritative current
revision pointer without rewriting their stored draft/version snapshots.

## Live HTTP verification on Render Free

An active Payload admin can GET `/admin/api/survey-parity-verify` using their
existing session cookie or native JWT authorization. No query parameters or
body are accepted. Learner, disabled and stale admin identities are denied;
identity comes from server authentication and is rechecked in PostgreSQL.
The endpoint reuses `verifyReadOnly` on the existing internal service pool:
repeatable-read READ ONLY, bounded statement/lock/idle timeouts, no Payload
bootstrap, migration, audit write or fixture provisioning. It returns only
`ok`, migration state, catalog counts and parity counts with private no-store
headers. HTTP 200 means healthy; 503 means unhealthy or unavailable (generic
errors). A successful response is live parity evidence; deployment alone is not.
No external Postgres allowlist, SSH or one-off job is needed.

## Opt-in staging survey fixture

Provisioning is a separate admin POST `/admin/api/survey-staging-fixture`, with
an empty body and `Origin` equal to the configured server URL. It never runs
from a GET or parity verification. All of these server settings must match:

- `APP_ENV=staging`, `RENDER=true`, service `srv-dc3hk5gu01pc73emb7n0`, hostname
  `course-hub-private-preview.onrender.com`, internal DB host
  `dpg-dc3hje8u01pc73em9lh0-a`.
- `EMAIL_SENDING_ENABLED=false`, `CMS_SURVEY_QA_FIXTURE_ENABLED=true`.
- `CMS_SURVEY_QA_LEARNER_ID` identifies an existing active `testUser` learner
  above ID 4 at `example.test` or `example.invalid`. A `testUser` flag alone
  does not qualify an external mailbox. Use a dedicated reserved-domain
  synthetic learner; the endpoint creates no users, credentials or sessions.
- Survey migration is already independent at epoch >= 1. This endpoint never
  runs backfill, cutover, rollback or changes migration state.

The transaction creates only reserved `cms-phase3-qa` synthetic course/survey
records, one lesson, two optional assignments and that learner's enrollment.
It reuses the existing default question and `Fixture` text. It makes no email,
provider, checkout, outbox or filesystem calls. Protected courses are refused.
Concurrent/repeated requests return the same IDs and paths without updates;
collisions, revoked enrollment or edited fixtures fail closed without repair.
Failures roll back all fixture rows. Existing records are never deleted.
Disable the enablement flag after provisioning; fixtures remain available.

After an authorized staging deployment, sign in as the configured synthetic
learner and open the returned `standalonePath` and `lessonPath`. Require actual
HTTP 200 and a hydrated survey on both. Use the existing Phase 3 QA runner at
390px/1280px in light/dark RTL; retain screenshots, browser errors and exact
build SHA. Do not claim staging verification from disposable-DB tests alone.
The unit suite covers admin/IDOR/gates; Phase 3 integration covers all-table
fingerprints, PostgreSQL rejection of an injected UPDATE in READ ONLY,
concurrent/idempotent seeds, scoped runtime reads and collision rollback.
The full HTTP smoke also exercises the registered authenticated parity route.

## Staging reconciliation learner preflight (Issue #2)

Reconciliation checks the configured fixture learner inside the transaction,
after the current admin/database checks and before response-table locks,
backfill, cutover DDL or fixture writes. It reuses the direct seed's exact
reserved-domain query and keeps its row lock until commit/rollback. An invalid
learner returns HTTP 503 with the fixed admin-only reason
`synthetic-learner-required`; other failures keep the generic response. No email,
user record, SQL or database exception is included.

The observed staging configuration selected an active `testUser` learner with
an external mailbox. The fixture's domain guard rejected that identity after
cutover, so the complete transaction rolled back: epoch stayed zero, all three
legacy responses had no evidence/references (parity 503, unmatched 3), and the
absent fixture placement returned survey 404. Schema-push and forward-migrated
disposable proofs both pass with a valid reserved-domain learner; catalog
validation and synthetic identity guards must remain intact.

For an explicitly authorized staging repair:

1. Keep email sending disabled and acquire the existing exclusive staging
   operations hold. Inspect the selected learner's active role, `testUser` and
   reserved domain. Never modify a real account or re-enable a disabled account.
2. If no eligible identity exists, create a **new** dedicated learner using the
   established admin user creation flow: reserved `example.test`/`example.invalid`
   mailbox, `testUser=true`, `disabled=false`, no marketing consent, new private
   password, ID above 4. Set `CMS_SURVEY_QA_LEARNER_ID` to that ID. Do not copy or
   change the existing external QA learner's email.
3. Follow the signed operations collector, live-deploy/commit binding, inventory,
   maintenance and one-operation workflow already used for staging cutover.
   Changing a learner ID never bypasses those requirements. Submit only the
   fresh authorized reconciliation envelope.
4. Require parity HTTP 200, independent epoch 1, equal response/evidence counts,
   zero changed/unmatched, and hydrated HTTP 200 on the returned standalone and
   lesson paths as the dedicated learner. Retain the requested RTL/theme/width
   screenshots. Disable both fixture/reconcile flags, clear the temporary hold
   and redeploy; the synthetic fixture remains available. Leave email sending
   disabled. Production and main are outside this procedure.
