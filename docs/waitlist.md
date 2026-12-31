## Masa email readiness boundary (tasks#126)

Waitlist intake remains separate from delivery under the #101 default-deny policy;
it accepts registrations with the permitted confirmation type enabled and sends
no email itself. Readiness does not open registration or payment. Conversion
launch and each batch remain manual and require all existing approvals and
transport checks, plus a valid approval for the offering's explicit Masa cohort.
This slice does not authorize conversion transport or change intake feature gates.
Simulator checkout evidence permanently excludes its learner/course pair from
course delivery and conversion delivery even after simulation is switched off.
No course, cohort or template is approved by migration. The readiness approval
workflow and automatic course-email delivery remain a follow-up; see course-emails.md.

# Course waitlist

Writer: Codex Executing Engineer fallback after two provider-limit failures. Independent review is owned by the coordinator; this document is not a review verdict.

This additive subsystem is opt-in per course. Existing offerings, legacy interest evidence and general site/water signup keep their existing behavior. No historical interest is imported. Turning the feature off closes migrated registration without falling back to legacy writes. New tables retain evidence; migration down intentionally refuses destructive rollback. No mail transport, cron, queue, enrollment creation or automatic status changes are part of the waitlist.

## Activation and reporting

Default is disabled. Required server-only configuration:

- `WAITLIST_ENABLED=true`
- `APP_ENV=staging` with `WAITLIST_ORIGIN=https://course-hub-private-preview.onrender.com`; local disposable QA also permits `APP_ENV=local` with an exact IPv4 loopback HTTP origin and port.
- `EMAIL_SENDING_ENABLED=false` normally. Narrow enrollment-confirmation sending or the singleton test may coexist with intake when `EMAIL_ALLOWED_TYPES=enrollment-confirmation` and a valid `EMAIL_ENROLLMENT_CUTOFF` UTC timestamp are configured. Missing/invalid narrow policy with either email switch on fails intake closed.
- `EMAIL_TEST_SEND_ENABLED=false` (or absent) normally; only the separately authorized one-off test job sets it true.
- `WAITLIST_CONVERSION_ENABLED=false` (or absent) remains required; any enabled/invalid conversion flag still closes intake.
- `WAITLIST_RATE_SECRET`: at least 32 characters, managed as a secret. Rotation resets contact/IP token matching for future buckets.
- `WAITLIST_EXCLUDED_EMAILS`: comma-separated **exact normalized mailboxes**. A masked identity is rejected. The actual identity was not supplied to this task and must be configured by its owner. No guessed Gmail pattern is used.
- Optional `WAITLIST_EXCLUDED_ENTRY_IDS`: comma-separated positive IDs for explicitly identified phone-only fixtures; `WAITLIST_EXCLUDED_PHONES`: verified linked E.164 phones. Neither is inferred from anonymous submissions. A trusted Admin must configure verified links.
- `WAITLIST_TRUST_RENDER_PROXY=true` only when the hosting proxy owns the rightmost forwarded address and strips untrusted suffixes. Without that explicit configuration, Production activation is disabled; only non-Production fixtures retain a bounded unknown-address bucket. Client headers are never trusted in local mode.
- Optional `WAITLIST_GLOBAL_LIMIT` positive integer, default 1000 per 15-minute bucket. IP limit is fixed at 5/15 minutes. Limits use keyed tokens, not raw contacts or addresses; no physical cleanup is scheduled.

Reporting and CSV refuse to run without valid exact exclusions. Native list access applies the same exclusions before pagination/counting; no include-test override exists. Distinct records are not a promise of unique-human counts: shared family phones deduplicate, while disconnected email-only/phone-only requests may be separate records. The course panel displays active interest (waiting + notified), eligible total, converted and unsubscribed separately. Dates in its workflow use Asia/Jerusalem; native fields are UTC storage.

## Admin workflow

The existing course editor embeds **Course waitlist**, using Payload native styles. Save its configuration first, then explicitly confirm a mode change. The workflow edits headline, description, estimated-price label, confirmation, cohort presentation and wording version without changing transactional price. Opening requires existing offering readiness and published consent/screening evidence. Checkout still uses the established offering resolver and screening/consent path. Scheduled commerce stays closed until its valid window.

Native lists/details are read-only and filterable. The course panel provides course/cohort/status filters, pagination, CSV links and revision-checked status actions. Exports default to waiting/notified; `status=all` explicitly exports all eligible statuses. Maximum 10,000 rows and 10 MiB, with query timeout and no silent truncation. Export does not change lead status. All text passes through the shared formula-safe CSV encoder.

Status actions require explicit verified evidence: notification already approved and performed externally, verified request to unsubscribe/renew, or a verified existing active same-course enrollment ID. They never send notifications or create enrollments. Conversion is terminal even after suppression. Repeating current status does not add events. The first historical transition timestamps survive subsequent cycles.

`/admin/api/waitlist/` endpoints independently authenticate enabled Admins. POST commands require canonical Origin and same-origin Fetch Metadata plus verified Payload session cookies. Native REST/GraphQL access and Local API reads enforce collection access. Native writes are denied even with Local API access overrides; SQL commands own writes, contact locks and immutable audit. Unmigrated commerce editors remain unchanged; migrated commerce mode/legacy-interest changes are guarded by the database facade.

### Masa CSV export

Open `/admin/collections/courses?where[slug][equals]=masa-banishima`, then open
that course at `/admin/collections/courses/<id>`. Scroll to **Course waitlist**
(the embedded section, not a separate tab) and select **Download waitlist CSV**
just below its heading. This exports all eligible statuses via
`/admin/api/waitlist/export?course=<id>&status=all`, using the actual course ID.
Do not use the separate `site-catalog-masa` editorial card record. No hardcoded
Staging/Production ID or course-title lookup is needed. The existing Admin session,
exclusion rules and export limits apply; downloading does not send messages.

## Learner routes

`/courses/[slug]/waitlist?cohort=<stable-key>` displays allowlisted public course/configuration data only. It is dynamic and noindex/nofollow. POST `/submit` supports JSON confirmation or progressive HTML 303 with no contact values in URLs. Validation, transient failure and rate feedback preserve values in browser memory. Confirmation is deliberately generic and is not proof of a stored record. Duplicate contacts, cross-contact collision and honeypots expose no row identity. The old course `/interest` GET safely redirects opted-in courses; its POST rejects them instead of writing parallel legacy evidence.

## Staging demo seed

Do not run automatically. `payload run staging/waitlist-demo.ts` requires all activation guards plus:

- feature branch `feat/course-waitlist*`, exact private staging origin, approved Render internal DB shape;
- `WAITLIST_SEED_DATABASE` equal to the verified staging database name;
- `WAITLIST_SEED_ADMIN_ID` of an enabled Admin, excluding protected user 4;
- `WAITLIST_SEED_MANIFEST` in a dedicated `/tmp/` job directory.

It creates only namespaced issue-31 synthetic course fixtures, configuration and optional undated cohort, no people or contacts. The draft learner courses have explicitly published marketing landing pages. Hebrew demo content and price estimates follow the authorized architecture brief (520 and 147-247 shekels). Existing protected courses are not looked up by title or edited. Reruns verify manifest ownership and exact revisions, then do nothing. Unknown slug ownership or an interrupted/changed manifest stops for review instead of adopting or overwriting data. The seed was not run against live staging in this task.

## Verification

- `node --test tests/waitlist.test.mjs`: normalization, config guard, CSV, input and access boundaries.
- With a **new disposable local database** on 127.0.0.1:55439 named `waitlist`, activate using synthetic exclusions, then `payload run tests/waitlist-postgres.ts`: actual concurrency, contacts, SQL constraints, native Local API access, reporting fixtures, closure races, HTTP boundary, limiter outage/concurrency and zero-send checks. The test intentionally retains its owned fixtures for browser proof. It must not be pointed at existing data.
- `payload run tests/waitlist-bootstrap.ts`: local schema push/restart parity. The versioned migration uses the same SQL source; all named constraints/indexes are represented in the local schema adapter.
- `ops/qa/waitlist.cjs`: versioned runner pending independent QA installation review. It requires the synthetic fixture manifest, owned disposable DB and local server, captures both courses at 390/1280 in light/dark, and exercises error/confirmation/phone/duplicate, API access, export, CSRF, native Admin and mode closure. It uses `/srv/ops/qa` browser tooling, blocks external network requests, and verifies unchanged mail/queue/user/enrollment counts. It resets only rate counters in its explicitly required owned disposable DB; never use on staging.

No production, main, push, PR, merge, deployment, external messages or live demo configuration are authorized by this implementation. Independent PM/security review and exact secret identity configuration remain coordinator rollout gates.

UX polish: phone is always visible; name and at least one contact remain required. Confirmation focuses its heading without browser scrolling and scrolls the card below the sticky header, respecting reduced motion. The progressive 303 targets the same card fragment without JavaScript. The Hebrew RTL course panel uses scoped Payload theme variables; filter labels are stacked above their controls. The QA runner verifies both submission paths, visible phone and native Admin layout at 390/1280.

## Focused production preparation (tasks#44)

Production activation uses `APP_ENV=production` and the exact canonical
`https://gameofcreation.tech` for both `WAITLIST_ORIGIN` and `SERVER_URL`. If
`NEXT_PUBLIC_SERVER_URL` is set, it must match exactly. Aliases, paths, trailing
slashes, ports, credentials and mismatched environment labels fail closed.
Existing explicit activation, reporting exclusions and rate-secret requirements
remain mandatory. Both email switches and conversion stay off; unset independent
flags retain their existing disabled defaults. Paid provider redirects remain
hard-disabled by `correlationReady=false`. Develop retains conversion code behind its own flag; active waitlist intake
requires both independent flags to be unset or exactly `false`.

Before a future authorized activation, verify that Production runs behind Render,
that Render appends the actual peer IP as the last `X-Forwarded-For` value and
that requests cannot bypass that proxy. Only then explicitly configure
`WAITLIST_TRUST_RENDER_PROXY=true`; `RENDER=true` and canonical origins are also
required for Production activation. The final valid IPv4/IPv6 address alone is
authoritative. Earlier hops, `Forwarded`, `X-Real-IP`, malformed tails and scoped
IPv6 addresses are ignored. Missing trust disables Production activation rather
than placing ordinary users into one shared unknown bucket. Missing or invalid final
proxy addresses return a sanitized `503 waitlist_unavailable` at submission, before
rate admission, body parsing, contact processing or lead creation. The `unknown`
fallback is scoped to non-Production environments. No infrastructure or
allowlist changes are part of this PR. Staging trust also requires its exact
existing origin and a matching `SERVER_URL` if set.

Masa (`masa-banishima`) must be verified with `schedule.datesAnnounced=false`,
no announced introduction date and no open cohort override before any separately
authorized release. Reconciliation does not clear dates. Use only approved public
copy. Retain all data/schema on rollback and explicitly close legacy
`REGISTRATION_OPEN` before returning to old main. See the task report for the
concrete verification and non-destructive rollback sequence.

The develop HTTP route additionally defers Payload/pool initialization until after
activation and client-identity preflight. No flag is enabled by this merge.

Tasks#76 adds a Staging-only `mayim-marvim` profile. The existing capability
predicate gates reads and submissions, offering loaders and public route
inventory. The shared waitlist activation gate still applies. Name and required
email are the only visible personal inputs; the server rejects phone fields,
including empty forged fields, before honeypot/contact handling. Direct store
submissions enforce email/no phone too. Other offerings keep their original form
and contact rules. Supplied draft price sits beside submit. Query `sent=1` is
ignored for water: JS confirms a successful POST; non-JS POST renders a private
no-store confirmation rather than accepting a query-only success claim.

Create the dedicated offering and configuration after deployment through the
existing authenticated Admin API and waitlist configuration/mode commands. The
job REPORT.md records the exact idempotent procedure; no content apply tool,
seed, migration, email setting or production data change is part of this PR.
The offering has no lessons, catalog display hidden, draft learner state and no
checkout configuration. Its marketing landing flags enable only the existing
waitlist availability contract; they do not grant learning access or purchase.

`ops/qa/chronic-dehydration-open.cjs` exports `runChronicDehydrationOpenCase`.
The trusted operator supplies browser, exact Staging origin, screenshot directory,
resolved course/last-lesson ids, expected SHA and an `attest` callback. This
callback verifies saved runtime readiness before each fresh synthetic identity
and DB/email/job deltas afterward. The runner reuses the existing Google QA
state-bound code, identity derivation and privacy screenshots, intercepting only
provider navigation. It blocks other writes and all external requests. It covers
390/1280 light/dark RTL, both cards, entry, first and last lessons, referral,
name/email form, forged confirmation, submission and repeat entry. Synthetic
provider evidence is distinct from live Google verification.

## Task114 Masa free registration

The additive `20261229_180000_masa_free_registration` migration adds nullable
`price_stages`, `form_hint` and `submit_note` metadata and seeds the approved copy
only for `masa-banishima`. It sets the existing course policy to waitlist and the
catalog CTA to its registration route. It does not import, update or constrain
registrants; down intentionally retains all metadata and evidence. Apply through
the normal later deployment migration, never by running against live data here.

Configure up to two **Display price stages (ILS)** in the existing course waitlist
settings. Labels, amounts and optional notes display identically on registration
and course pages; they do not affect transactional pricing. Save settings using
the existing revision-checked command. Empty stages are hidden. Optional public
form hint and submit note are in the same editor. Masa shows required name/email
and rejects any forged phone field; other existing course profiles keep their
contact requirements. Successful POST is required for confirmation.

The existing admin-only CSV now explicitly includes `created_at` alongside
`full_name`, `email_normalized`, `course_title` and retained phone/status/source
columns. Phone-only waitlist rows keep their stored name and phone and have an
empty email cell; absent nullable values encode as empty cells without invented
names/emails. Legacy `course-interest` evidence remains in its existing Admin
collection/export; this task neither moves nor silently imports that separate
subsystem into the waitlist. Formula escaping applies to every text cell.

For disposable local proof use the task114 fixture/environment guard and runner
in `ops/qa`; instructions are in `ops/qa/task114.md`. Never point these at existing
or live data. The runner writes only to its explicitly owned synthetic fixture.


### Configurable payment schedule prerequisite (Task114 F1–F3)

`schedule.paymentRequiresDates` defaults false, preserving legacy/self-paced
undated commerce. Enabling it requires announced dates plus a valid zoned start
before payment; all existing schedule/readiness/provider checks still apply.
The additive `20261229_190000_payment_schedule_rule` migration enables it only for
Masa as data configuration. Down intentionally retains the fail-closed setting
and column. New/different courses opt in through the English Schedule Admin field.
The domain resolver, coupon, conversion and legacy adapters share this prerequisite;
there are no Masa slug exceptions in domain or catalog behavior. Apply the migration
before serving this runtime; an absent setting preserves legacy behavior.

A waitlist course with this prerequisite is projected as scheduled free registration:
its authored catalog copy remains authoritative and its action omits the pending-date
notice. Other catalog offerings preserve their existing copy and date notice.
The local runner uses both Masa and chronic-dehydration and runs
`ops/qa/task114-verify-shots.cjs` for complete matrix, PNG hashes and computed
confirmation/intro typography equality. Human visual acceptance remains independent.

## tasks#114 catalog correction

The insert-only site seed owns `site-catalog-masa`, a separate catalog-only Course
from the registration Course `masa-banishima`. Migration
`20261229_200000_masa_catalog_card` snapshots and updates only the former's six
catalog columns. It reuses the append-only `course_release_backups` table. Repeated
up calls preserve the original snapshot and skip identical writes. Down restores
those exact prior values only while all six fields still equal the migration's
approved values; later editorial changes are preserved. The snapshot is retained.
No course policy, schedule, contact, registration or enrollment is changed.

There is no stored pending-date note: `CatalogAction` renders it only for an
upcoming card with `showPendingDate`. Commerce reconciliation can keep a separate
editorial row upcoming even with `catalog.display=open`. For a card without its
own policy, `site/catalog.ts` resolves an exact local `/courses/<slug>` or
`/courses/<slug>/waitlist` destination against the canonical registration policy.
A waitlist policy requiring payment dates suppresses the pending note and retains
its authored description. The card's own policy takes precedence. External URLs,
query strings, fragments and unrelated paths cannot inherit this behavior. The
migration supplies its approved CTA href; no policy is copied and the existing
payment gate continues to apply to the real registration Course.

## Enrollment confirmation coexistence (tasks#101)

`activationReady` no longer requires both email switches to be off. It accepts a
valid narrow enrollment-confirmation policy while retaining explicit boolean checks,
all origin/proxy/reporting/rate-secret guards, and the conversion-disabled guard.
This keeps `/courses/masa-banishima/waitlist` open during narrow outbox sending
and during an authorized singleton test. Intake creates only waitlist evidence; it
never creates an enrollment or queues/sends an email. Conversion dispatch rejects
its email type before DB access, even with an injected no-network transport.

Configure the web and tdspace-outbox independently; updating the web alone does
not update the cron build or environment. Both services must run the new code
before later activation. Source Blueprint declarations are dashboard-managed
(`sync: false`) and do not enable anything. See [the exact service matrix and
one-off command](enrollment-confirmation.md). Tests in
`tests/enrollment-confirmation.test.mjs` submit the real HTTP handler using
synthetic stores under all three switch states, verify successful intake without
enrollment/email writes, and prove conversion never reaches a transport.


### tasks#126 second slice: cohort identity foundation (not activation)

Cohort membership must be recorded explicitly, never inferred from course readiness.
This slice adds internal, immutable enrollment/template/send bindings. An enrollment
may belong to more than one cohort without replacing its course-wide portal access.
Each cohort has its own logical template key and its own physical template record;
the existing course/key and template/user uniqueness rules remain intact. Composite
foreign keys reject cross-course, cross-cohort and cross-learner send bindings.
Existing enrollments, templates and send history are not assigned to a cohort.

These tables have no writable Payload collection or endpoint. Masa delivery remains
denied by emails/policy.ts. Follow-up work must atomically write bindings with new
records, apply cohort readiness at every delivery boundary behind a new default-off
Masa switch, and implement deployment-fixed cutoff, Admin dry-run/approval/revocation
and approved-copy draft generation. No catch-up is authorized or implemented. Do not
activate or release this foundation as a complete automatic sender. December
legacy templates and pending/failed/unknown/sending records remain untouched.

Masa cohort emails now have their own default-off `EMAIL_MASA_ENABLED` gate and Admin readiness workflow (see course-emails.md). Waitlist intake policy and manual conversion launch remain unchanged; cohort email approval does not open commerce or authorize conversion.
