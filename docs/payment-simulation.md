# Staging payment simulation (tasks#119 / PR441 correction)

The simulator is a synthetic-learner adapter for the **existing** Masa course
(`masa-banishima`), at **360 ILS / stage A**. It runs through ordinary HTTP on a
free Render web service. It requires no Render job, SSH, worker, manual SQL or
fictional course. It never changes public course commerce, dates, registration
policy, waitlist configuration, public conversion offerings or public invitations.

## Deployment configuration after independent review

Deploy the reviewed commit through the normal forward migration process. The
additive `20261230_140000_payment_simulation` migration installs the separate
`payment_simulation_checkouts` table and retained-evidence guards. It copies only
explicit SELECT/INSERT/UPDATE grants from `checkout_intents` to the new table;
no ownership, DDL, DELETE, TRUNCATE or public grants are added. Normal migration
credentials remain separate from the runtime connection. Disabling the feature
is the rollback; keep audit data. No deployment or remote change was made during
this correction's local proof.

Required application settings (these are names and non-secret values):

```dotenv
APP_ENV=staging
PAYMENT_SIMULATION_ENABLED=true
EMAIL_SENDING_ENABLED=false
WAITLIST_ENABLED=true
WAITLIST_CONVERSION_ENABLED=false
QA_GOOGLE_MOCK_ENABLED=true
SERVER_URL=https://course-hub-private-preview.onrender.com
WAITLIST_ORIGIN=https://course-hub-private-preview.onrender.com
EMAIL_TRANSPORT=capture
```

Keep the existing absolute private `EMAIL_CAPTURE_DIR`, `PAYLOAD_SECRET`,
`WAITLIST_RATE_SECRET`, `WAITLIST_EXCLUDED_EMAILS`, database URLs, gate settings,
`EMAIL_ALLOWED_TYPES`, `EMAIL_ENROLLMENT_CUTOFF`, `EMAIL_LINK_SECRET`,
`EMAIL_TEST_SEND_ENABLED`, `WAITLIST_CONVERSION_TRANSPORT_ENABLED`, and all other
#440 email policy settings unchanged. The hosted QA runner requires
`EMAIL_PROVIDER` unset or exactly `log` alongside capture, with `BREVO_API_KEY`
absent. Empty strings, other provider values, casing variants and whitespace are
refused by the hosted QA runner. Do not change email policy or transport
flags to make a journey pass; missing prerequisites are a stop condition.
`NEXT_PUBLIC_SERVER_URL`, if supplied, must equal `SERVER_URL` exactly.

Render must supply its real identity; do not spoof these markers:

```dotenv
RENDER=true
RENDER_SERVICE_ID=srv-dc3hk5gu01pc73emb7n0
RENDER_EXTERNAL_HOSTNAME=course-hub-private-preview.onrender.com
```

This is **course-hub-private-preview**, not `tdspace.onrender.com`. The latter is
production (`srv-dc5t55s9v7es73btkb3g`) and is always denied, including with a
mis-set staging APP_ENV. Explicit production, missing/unknown APP_ENV, wrong or
contradictory origin/service markers, missing opt-in or emails not explicitly
false all deny. The legacy `isTdspaceStaging` helper is unchanged; its other
caller is the learner preview adapter. Simulator identity does not widen it.

The newest non-secret inventory used for this correction was
`/srv/ops/env-inventory/staging-20261230T083908610Z.txt`. It lists the existing
Google, capture, waitlist, conversion and #440 email keys; it does **not** list
`PAYMENT_SIMULATION_ENABLED`. Values were not inspected or changed. Render's
built-in identity markers need not appear in an application-key inventory.

## Repeatable HTTP journeys

1. Start a fresh browser context behind the existing preview gate. Use the existing
   KOD134 Google flow with a fresh random 128-bit run ID, **login** entry, real
   `/auth/google/attempt` state/cookie, and the matching synthetic callback code.
   See `ops/qa/enrollment-e2e.md` in the installed operations package for that seam.
   Never substitute a learner password, Payload admin cookie or fabricated session.
2. The verified exact `kod134-qa-login-<runID>@example.invalid` and matching Google
   subject are qualified as `test_user` inside the identity transaction, only when
   both the existing QA seam and simulator capability are active. Existing unrelated
   email rows, admins, disabled users, user 4, course-entry identities, unverified
   identities, real Google subjects and real email addresses are refused. A test
   flag or test-looking email alone is insufficient on hosted Staging.
3. Open `/courses/masa-banishima/payment-simulation`. Anonymous access redirects
   through `/login?next=%2Fcourses%2Fmasa-banishima%2Fconsent`; the existing consent
   route sends only a qualified synthetic learner to the simulator. Ordinary users
   retain their existing route behavior.
4. Select `Normal` or `Waitlist conversion`, enter synthetic first/last names,
   approve the existing safety consent and press `Continue`. The CSRF-protected
   POST to `/courses/masa-banishima/payment-simulation/start` creates all missing
   **simulator-owned** prerequisites and the real checkout intent atomically.
   No setup GET writes and no admin/SQL preparation is required.
5. Choose `Success` or `Failure` on `/payment-simulation/<intentId>`. Success uses
   `grow/intake.ts` → `processGrowPayment` → existing student/enrollment settlement.
   Conversion additionally reuses the ordinary waitlist settlement operation in
   the same transaction. Failure grants no access. Reloading or contradicting a
   terminal result cannot change it. After failure, `New simulation` starts another
   attempt; use a fresh synthetic identity for an independent success case.
6. The public `/courses/masa-banishima/waitlist` remains open, including actual
   form submission, while `WAITLIST_CONVERSION_ENABLED=false`. Never enable the
   global conversion flag or open registration to test the adapter.

The server supplies an ephemeral, intent-required, reconciled commercial snapshot
(36000 minor units, ILS, revision 1, namespaced simulation page ID) over the existing
course. It reuses repository safety/marketing consent wording in the immutable,
namespaced `payment-simulation-masa-v1` policy; it creates no new public copy.
The simulator deliberately supplies its own consent/commercial prerequisites and
does not inherit public screening or date readiness. Course absence, archive,
pause and the global emergency checkout closure still deny. The public resolver
and all public screening, date and commerce gates retain their normal behavior.

`payment_simulation_checkouts` owns journey, learner, intent, invitation status,
expiry and terminal outcome. Conversion creates only a namespaced synthetic
waitlist entry, never accepts an existing ordinary entry and never inserts a
`registration_offerings` or `waitlist_invitations` row. Success converts that owned
entry and redeems the simulation invitation; failure leaves the entry waiting and
records an active invitation for another attempt. The intent's 30-minute expiry
and the invitation's expiry both apply. Lock order remains email-advisory → learner
row → simulation/intent → owned entry. Partial enrollment/settlement rolls back.

## Audit and outbound isolation

Persisted provenance is `webhook_inbox.provider=payment_simulation`,
`payments.provider=simulation`, `simulation:` references and the separate owned
checkout row. The authenticated no-store GET `/payment-simulation/<intentId>/state`
returns only that learner's owned journey/price/outcome/access/waitlist/invitation
and public mode for hosted QA; it exposes no email, name, token or collection list.
Other learners, anonymous callers and production get no evidence. Generic
integration intake cannot claim the reserved simulator provider and generic
integration/Grow retries never settle it. Both Grow configuration and the final
transport block calls while the simulator is active; no Grow approval is queued.

No mail worker runs. Email enrollment events remain governed by the unchanged
#440 type/course/template/cutoff policy, suppression and idempotency checks.
`EMAIL_SENDING_ENABLED=false` remains mandatory; no mail policy or sender bypass
is introduced. Browser guards block every external hop, popup, subframe, worker
and WebSocket, including Google's authorization request after capturing its state.

## Hosted QA runner (implemented, never executed remotely by this job)

After independent exact-commit review and an authorized deployment, run the
repository's `ops/qa/payment-simulation.cjs` with the existing QA Playwright package.
Do not overwrite installed `/srv/ops/qa` files before that review. The entrypoint
is import-safe. It takes no caller-selected identity/course/run ID and requires:

```dotenv
TASK119_HOSTED=true
TASK119_SHOTS=/absolute/private/job/shots
QA_VERIFIED_STAGING_DB_HOST=<independently verified staging host>
QA_PRODUCTION_DB_HOST=<independently verified distinct production host>
```

Also provide the application settings and Render identity above as an independently
verified operator snapshot. Do not pass DATABASE_URL to hosted mode. If an outer
preview gate is enabled, inject its existing `STAGING_GATE_PASSWORD` only in memory
and set `STAGING_GATE_ENABLED=1`; the runner authenticates each empty context with
one bounded form/CSRF exchange and checks its cookies/303. It does not import admin
or learner state. With `PLAYWRIGHT_BROWSERS_PATH` pointing to the existing QA browser:

```sh
node ops/qa/payment-simulation.cjs
```

This future run writes synthetic staging users, consents, intents, payments,
enrollments, simulation invitations and waitlist entries. It therefore needs an
explicitly authorized hosted test task. It sends no email or payment request and
does not clean up records. Production origins and contradictory markers are refusal
cases. It runs normal/conversion × success/failure, checks persisted owned state,
submits four distinct synthetic public waitlist forms and captures 64 PNGs at
390×844 / 1280×900, light/dark, consent/choice/result/waitlist. Per-hop CDP and exact bounded
POST contracts guard all browser traffic; unrelated speculative GETs are aborted.

## Local newest-dump and replacement proof

Use Node 24.22.3 from
`/root/.local/share/fnm/node-versions/v24.22.3/installation/bin`, the fixed repository,
and an owned PostgreSQL at `127.0.0.1:55519/task119_<suffix>` (user `task119`). Restore
the newest archive from `/srv/backups/staging-db` into an empty disposable database,
never a live connection. The verified archive was
`course-hub-private-preview-db-2026-12-25.dump` (19,532,603 bytes, 25 December 16:47 UTC).
It contains existing Masa ID 8, 520 ILS public commerce and no published consent or
public conversion offerings. It requires forward migrations for the newer public
waitlist configuration, #440 template and this additive simulation table.

A PostgreSQL 17 restore client is required for archive format 1.16. When restoring
this managed dump onto vanilla PostgreSQL, remove only managed `pg_attver` column
metadata statements; for PostgreSQL 16 also remove `SET transaction_timeout`.
Stream restore data privately to psql; never print data, auth state or raw PII.
Do not copy the repository/dependencies into the evidence directory.

Local proof settings (use isolated, non-secret local values for the two secrets):

```dotenv
APP_ENV=local
PAYLOAD_LOCAL_BENCHMARK=1
PAYLOAD_PROOF_DIST=.next-proof
PAYLOAD_MIGRATION_TEST=1
PAYMENT_SIMULATION_ENABLED=true
EMAIL_SENDING_ENABLED=false
EMAIL_TEST_SEND_ENABLED=false
WAITLIST_ENABLED=true
WAITLIST_CONVERSION_ENABLED=false
SERVER_URL=http://127.0.0.1:8919
NEXT_PUBLIC_SERVER_URL=http://127.0.0.1:8919
WAITLIST_ORIGIN=http://127.0.0.1:8919
WAITLIST_EXCLUDED_EMAILS=excluded@example.invalid
TASK119_FIXTURES=/absolute/private/job/fixtures.json
TASK119_SHOTS=/absolute/private/job/shots
TMPDIR=/absolute/private/job/tmp
NODE_OPTIONS=--require=/srv/codex/repos/the-digital-space/.github/scripts/ci-loopback.cjs
```

Keep Render markers absent locally. Set local-only PAYLOAD_SECRET and
WAITLIST_RATE_SECRET to 32+ characters. No real provider credentials are needed.
Run, with NODE_ENV=production:

```sh
node --import tsx staging/migrate-render.ts
node node_modules/payload/bin.js run tests/payment-simulation-fixture.ts
npm run build
node node_modules/payload/bin.js run tests/payment-simulation-local-server.ts
# Separate terminal, same local settings and QA Playwright browser path:
node ops/qa/payment-simulation.cjs
```

The fixture supports both an empty CI database and a migrated restore. The restore
path never creates a course; it compares the existing public course/configuration
snapshot before/after and checks email/Grow count deltas. Only an empty CI database
gets a local Masa test record. The local server creates no navigation course or
unrelated enrollment. It uses the real OAuth handlers, identity store, KOD134 code
verification and qualification helper, with an explicit **test-only loopback OAuth
config/strategy adapter** because the production seam refuses local origins. This
proves real local Next pages and persisted settlement, not live hosted seam activation.

Repeat the same steps on a second empty database restored from the same archive,
without carrying simulator rows, policy, users, sessions or a setup script forward.
Only migrations plus the HTTP POST recreate the prerequisites. This is the replacement
regression; deploys and full database replacement do not require a remembered user ID,
one-off enabling row, public offering setup, SSH or a free-tier job.

Additional Staging-runtime verification used the exact service/origin with
`APP_ENV=staging` and the unmodified application Google handlers, backed entirely
by local PostgreSQL and a private local TLS/CONNECT proxy. The proxy permitted
only the Staging hostname and tunneled it only to loopback; the application's
existing loopback TCP guard blocked other server egress. This exercised the
hosted-runner mode without contacting hosted Staging. Its local gate was disabled;
the hosted preview gate and restricted runtime database role were not exercised.
Evidence and transport details: the task report's `staging-shape/` artifacts.

## Grow/Make contract mode (tasks#130, still off by default)

With `GROW_MAKE_PAYMENTS_ENABLED=false` (or absent), simulator behavior and evidence
response shape remain unchanged. With the main flag true **and** the existing isolated
simulator capability enabled, synthetic intents additionally retain independent
reference/process bindings and run the same Grow/Make normalization and decision checks.
They still settle through existing enrollment/conversion machinery with
`payment_simulation` inbox and `simulation` payment provenance. No real A/B call or
Make credit is used. The repository QA runner checks contract evidence only in this mode;
installed `/srv/ops/qa/payment-simulation.cjs` and its defaults remain unchanged.

The local parser/adapter unit suite is `node --test tests/grow-make.test.mjs`.
Against the same newest disposable restore and loopback guard, run
`node --import tsx tests/grow-make-db.ts` with `T130_HASH_REPORT` set to a private job
JSON path. This fixture requires `127.0.0.1:55519/task119_t130proof`, creates only
synthetic records (course ID above protected IDs), uses mocked Make transports and
checks all pre-existing rows by count/hash. It does not activate or edit existing CMS
courses. Existing `tests/payment-simulation-fixture.ts` supports both contract modes.

`ops/qa/grow-make-consent.cjs` captures actual consent-route JSX through synthetic local
request/data seams, at 390/1280, light/dark, RTL. It requires `APP_ENV=local`,
`EMAIL_SENDING_ENABLED=false`, the loopback guard and absolute `T130_CONSENT_SHOTS`.
It checks optional phone with the main flag off and required phone only with both flags,
reusing approved labels. This rendering proof supplements the real Next simulator runner;
it is not a real authenticated payment-provider browser journey.

In Grow/Make contract mode, successful simulator receipts record a synthetic approval outcome.
The server-only fixture option `finishSimulation(..., {approvalFailure:true})` retains access
with a failed simulated approval; an identical success redelivery retries only that simulated
approval, increments attempts and records success without enrolling again. This option is not
accepted by browser forms and never invokes Make. The on-mode integration fixture proves it.
