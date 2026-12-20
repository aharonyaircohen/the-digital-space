# Survey Phase 2: sandbox migration and compatibility

This phase adds identities, Payload draft history, immutable revisions, assignments,
response references and migration evidence. The existing learner/Admin UI and routes
remain in use. Hidden collections deny API CRUD; Phase 3 owns their authoring flows.
No palette or approved wording changes. No rollout, deployment or provider actions.

## Operators

Keep `EMAIL_SENDING_ENABLED=false`. The CLI intentionally accepts only the owned
loopback fixture database `cms_phase2` on port 55473. Do not repoint it at live data.
A live rollout needs separate authorization and an operator-reviewed manifest.
Node 24.22.3 and PostgreSQL 16 are required.

```sh
export EMAIL_SENDING_ENABLED=false
export CMS_PHASE2_TEST_DATABASE_URL=postgres://cms_phase2@127.0.0.1:55473/cms_phase2
export TMPDIR=/absolute/job/tmp/cms-phase2-proof
node surveys/phase2-cli.mjs dry-run "$TMPDIR/manifest-1.jsonl"
node surveys/phase2-cli.mjs backfill 100
# Repeat bounded backfill until {"courses":0,"responses":0,"done":true}.
node surveys/phase2-cli.mjs verify
node surveys/phase2-cli.mjs cutover --old-writers-retired
node surveys/phase2-cli.mjs rollback
```

Apply the registered `20261219_120000_cms_surveys` expansion before these commands.
Local schema-push startup installs the same functions, evidence tables and checks.
Dry-run uses one repeatable-read, read-only snapshot and bounded keyset pages;
stdout contains counts/hash only. Each exclusive-created manifest is mode 0600
inside the job TMPDIR. Manifests contain raw evidence/PII: retain in restricted
storage, never print, commit or upload them as public CI artifacts. Files and
clusters created by the proof runner are retained. The runner stops only its PID.

Every embedded `survey_*` field is captured without normalization, including null,
empty arrays, disabled flags, envelope whitespace and the deliberately ignored
`survey_after_opens_at`. Resolved embedded and first-eligible-response definitions
are separate. Current envelopes use existing trim/default behavior; historical
response envelopes are explicitly unknown, even when questions equal today's.
Question IDs derive from exact canonical JSON snapshot plus original position;
array order and original JSON remain separate from normalized question metadata.
PostgreSQL JSONB already canonicalizes object representation before this phase;
no claim is made to recover preexisting JSON source formatting.

Backfill processes at most 1,000 courses and 1,000 unresolved responses per
transaction. It records an append-only checkpoint/audit and every original response
JSON/hash before changing references. Repeating completed batches creates no new
revisions or evidence. Changed course sources are revisited even below the
checkpoint. Deterministic identity collisions or invalid question schemas fail
transactionally. Newly submitted legacy responses receive references and retained
original evidence in the same transaction as the existing domain-event insert.
Skips keep null answers and null submittedAt. Preview/test snapshots are retained;
they do not freeze definitions or enter baseline reports/events.

## Fence, switch and rollback

Expansion retains the original unconditional `(user_id,course_id,stage)` index,
including inference for the old binary's predicate-free ON CONFLICT. Until the
first successful switch, the database accepts the old unreferenced course-service
INSERT protocol, stamps legacy provenance, resolves references and retains evidence
atomically. This recognizes the old writer protocol, never lesson provenance from
course context. Assignment response inserts are rejected during expansion. Existing
legacy readers therefore see only course responses and retain their original counts,
freezing and skip/gating behavior. The new compatibility readers also work throughout.

Before switching, pause submission ingress and background response jobs, drain
requests/transactions, and retire **every old application writer** (including workers,
CLI processes and old replicas). Install the new compatibility service on every
writer before resuming ingress. Keep this operational fence in place through the
successful switch transaction; the explicit `--old-writers-retired` assertion is
required and must only be supplied after that retirement is verified. It is an
operator assertion, not automatic process discovery. New generic responses become
writable only after successful cutover. Old binaries must never resume afterward,
including after selector rollback: their readers cannot distinguish lesson rows and
their predicate-free conflict target cannot infer the retained partial index.

The database state row is the single selector (`legacy`/`independent`). All existing
submission transactions take advisory fence `(724021,2)` before user/course locks.
Assignment mutation and course statement triggers take the same fence. The switch
uses bounded lock/statement timeouts, rejects stale course source snapshots and
more than one bounded batch of pending responses, catches up, and verifies every
reference/original hash before switching. An unexpected writer or lock conflict
aborts the transaction; retry the bounded batch/switch rather than bypassing locks.
The successful transaction takes an ACCESS EXCLUSIVE response-table lock to drain
in-flight raw writes, then replaces the unconditional index with the exact partial
index below, validates evidence and sets the selector atomically. Lock acquisition
has the same bounded timeout; lock-order contention may abort and must be retried
under the operational fence. A failed switch rolls back the index change as well.
Required response references become SQL NOT NULL only at successful cutover.
Nullable submittedAt remains intentional for skips. No destructive down migration
is available.

The compatibility adapter reads pinned assignments/revisions after the switch
while keeping its old form/report/comparison shapes and event idempotency keys.
Embedded survey fields become database read-only. Legacy assignment rebindings
are blocked while rollback is allowed. Existing writes keep all original legacy
course/stage/questions/answers/preview fields, so rollback changes only the selector,
retaining new IDs, standalone/lesson responses, immutable revisions, evidence and
events. New generic routes are absent in this phase. Rollback never converts new
placements into legacy rows and never relaxes required references after cutover.

After the first successful switch, only explicit compatibility course-service writes
set `legacy_course_stage=true`; unreferenced old-protocol inserts are rejected even
after selector rollback. Rollback uses the new compatibility service, preserves the
partial index and required references, and never requires a destructive old-binary down.
The retained index predicate is exactly:

```sql
WHERE legacy_course_stage IS TRUE AND course_id IS NOT NULL AND stage IN ('before','after')
```

Separate `(user_id,assignment_id)` uniqueness applies to all referenced responses.
Course and lesson placements have separate partial active indexes; custom
assignments use their own unique keys. All legacy readers/report joins explicitly
filter provenance, preventing lesson-before answers from resolving course gates.
Evidence relationships use RESTRICT in migration and Payload schema generation.
Published revisions, responses, migration evidence and audit rows reject mutation
or deletion; root/evidence TRUNCATE is also rejected. Payload's ordinary bounded
identity draft history remains distinct from immutable response evidence.

## Executable proof

```sh
npm run lint
npm run typecheck
npm run test:unit
PG_BIN=/usr/lib/postgresql/16/bin TMPDIR=/absolute/job/tmp/cms-phase2-proof \
  timeout 180 bash tests/run-cms-survey-phase2.sh
```

Run the DB runner as nonroot. It creates its own cluster and five empty databases,
uses only synthetic test-domain users, sends no mail, and never contacts providers.
CI runs it in `pr-checks.yml`. The focused SQL suite executes the actual migration
and adapter, compares **every** original response and course row, grouped counts,
manifest determinism/read-only behavior, repeated backfill, null skips,
preview/test/inherited/divergent/current snapshots, exact uniqueness, SQL
immutability/RESTRICT, scheduling/target constraints, stale-source cutover refusal,
exact predicate-free old-app insertion/replay/skip, expansion reader/freezing parity,
concurrent old insertion/cutover, required references, and retained
standalone data through rollback/recutover. The second suite boots actual Payload
and calls the existing authenticated submission service, reader, report,
comparison and gating functions before/after cutover; it checks concurrent replay,
event keys, test-user event exclusion and rollback of selectors without data loss.
The runner also executes existing survey, course-overview and content-visibility
DB proofs on three separate fresh databases, using their original behavioral
assertions and the new explicit legacy provenance on synthetic rows.

The writer's local results belong in the job RESULT.md. Independent Architect and
Security review is separate; these automated checks are not independent CLEAN.

Local schema-push restarts reconcile SQL-managed revision/placement indexes on
every initialization. Once the persisted epoch records a successful switch,
bootstrap also restores all five required response-reference constraints, including
when the reader selector has rolled back to legacy. The disposable runner reopens
the same database in two separate processes with one course and two lesson responses,
rejects duplicate placements/revision numbers, checks SQL NOT NULL and compares all
response evidence after each restart. SQL source loading uses native filesystem
paths, including when Next replaces the global URL implementation.

Courses created through the retained Admin after cutover atomically provision both
legacy compatibility placements in an AFTER INSERT database trigger. The existing
course statement fence serializes provisioning with cutover. Provisioning reuses
the migration resolver for defaults, closing-question inheritance and envelopes;
in independent mode sync fills missing placements without changing existing pinned
assignments or revisions. Disabled stages are provisioned too. Failed provisioning
rolls back course creation. Submitted responses keep legacy provenance so retained
lesson gates and selector rollback resolve them unchanged. The runtime proof creates
and publishes a new course after cutover, verifies enrollment and required-survey
checks, submits both stages, checks replay/event uniqueness and lesson access, and
compares the retained assignments and evidence through rollback and restarts.

Local startup transactionally reconciles the provisioning resolver and INSERT
trigger on every boot under the migration fence, including databases where the
Phase2 expansion marker already exists. It never replays expansion. The restart
proof installs the previous resolver and removes its owned fixture trigger before
reopening Payload; new-course submission/gating then works with retained evidence.

## Guarded staging HTTP initial cutover

POST `/admin/api/survey-staging-reconcile` requires the existing active Admin,
exact origin, no query, JSON content type, existing fixture/reconciliation opt-ins,
email disabled and exact staging service/internal DB identity. Production is
rejected before obtaining the DB accessor. Request body is bounded to 12KB and
contains only `{"manifest":"<compact JWS>"}`. Ed25519 verification uses jose with
fixed EdDSA and an Ed25519 SPKI key; no caller algorithm/key selection.

Operations preparation (coordinator only; writer does not deploy or invoke live):

1. Generate an Ed25519 operations key using established tooling. Keep private
   PKCS8 PEM in operations, permissions 0600. Install only the public SPKI PEM as
   `CMS_SURVEY_OPERATIONS_PUBLIC_KEY` on the exact staging service.
2. Acquire staging deployment/operator exclusivity, drain/retire old CLI/jobs,
   prohibit deploy/rollback/scale/job launches through commit or rollback. Set
   `CMS_SURVEY_OPERATIONS_HOLD_ID` to a unique 16–100 character token, and
   keep it through commit/rollback. Hold flag blocks
   both survey submit services, survey authoring/fork and course authoring.
   Set hold before collecting evidence, after any required service restart.
   Confirm RENDER_GIT_COMMIT matches the reviewed release (native Render env).
   Render has no assumed native deployment-ID env here: deploy ID is derived by
   the trusted collector from the single live deployment and signed. Runtime
   directly checks service/hostname/native commit; the hold prevents deployment
   changes. Do not configure a self-referential deployment-ID env that would
   itself trigger a different deployment.
3. Prepare a restricted JSON operator record with exactly `holdId`,
   `reviewedServices` (every service ID returned by paginated inventory), and
   `statement` (80–2000 characters). Statement must identify the operator/hold,
   record review of each worker/cron/job's DB relationship, CLI retirement,
   internal scheduled work, no extra DB clients/replicas, drained requests and
   prohibition on launching old binaries even after a selector rollback. Render
   does not expose a complete DB-client graph: this is a trusted detailed record
   for that gap, not an API-derived assertion. If the inventory cannot be reviewed,
   do not sign. No production env values or credentials are fetched.
4. With operations-only `RENDER_API_KEY`, run Node24:
   `node staging/collect-survey-operations.mjs FULL_COMMIT RECORD_JSON PRIVATE_PKCS8 OUTPUT_JSON`.
   Collector makes GET requests only to the exact staging service, its full deploy
   and one-off job histories, exact DB and paginated service metadata inventory.
   Requires one live reviewed commit, all older deploys in known non-running terminal states (deactivated, canceled, build_failed or update_failed), develop,
   autoDeploy=no, free, one instance, DB available and ipAllowList empty. Unknown
   states, API errors, pagination failures/truncation fail closed. Applicable cron,
   worker and other service job relationships are covered by the detailed record;
   collector fetches no unrelated service env or secrets. Broader Render key
   privilege remains an operations risk; never put it in app runtime.
5. Send OUTPUT_JSON with authenticated same-origin Admin POST immediately, within
   the 120-second window. Retain OUTPUT_JSON.evidence.json privately. Manifest
   binds fixed purpose/version, exact service/host/deploy/commit/DB/name/port,
   epoch zero, operation ID, hold ID, operator record and SHA256 evidence digest.
   Signature authenticates collector/operator evidence; it does not independently
   prove the provider's current inventory. Operational hold bridges that interval.
6. Keep hold on failure until rollback completes; recollect after expiry. Only
   release after parity GET returns 200 with evidence and zero unmatched and the
   authenticated synthetic learner survey route returns 200. Never restart old
   binaries. Do not change the external DB allowlist.

One transaction takes the existing advisory fence and ACCESS EXCLUSIVE response
lock before backfill/state-row locking. It checks actual current_database(),
active admin, expected epoch and guarded index/trigger catalog. Bounded backfill,
shared `cutoverInTransaction`, five NOT NULLs, independent selector/audit and fixed
synthetic fixture seed all commit atomically. No second-connection cutover or
migration credential promotion. Index DROP is schema qualified and guarded by
exact table, unique/valid/ready/plain three key catalog and exact known predicate.
Timeouts and freshness checks after locks and before commit bound the operation;
requests beyond 100 courses/pending responses refuse. Existing statement-level
course/assignment fences remain enabled. Pool acquisition uses existing production
5-second pool timeout. Initial cutover appends manifest in cutover audit. Matching
fresh retries preserve epoch/audit; later selector rollback refuses. Stale
requests cannot authorize any mutation; recollection creates a new operation.

Disposable tests use real test signatures and call the HTTP handler at epoch zero,
prove DDL rollback after cutover and fixture failures, original row/fingerprint
preservation, concurrent idempotent retry, parity HTTP200 and runtime placement
visibility. Live retirement, provider collection and rendered learner route are
coordinator verification steps after independent final-commit review/deployment.
