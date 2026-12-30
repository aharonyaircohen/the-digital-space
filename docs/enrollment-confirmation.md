# Enrollment confirmation policy (tasks#101, risk:l2)

Only `EMAIL_ALLOWED_TYPES=enrollment-confirmation` is supported. Missing/empty
values deny all mail; unknown types throw before delivery. This is bound to the
`enrollment-confirmation` template key, `enrollment` trigger and exact course slug
`chronic-dehydration`. Other courses' welcome emails, surveys, recordings,
reminders, broadcasts, waitlist and conversion are blocked. The provider also
requires matching structured rendering inputs and byte-for-byte approved subject/HTML/text; untyped messages cannot use Brevo or the public
capture factory. Existing low-level capture I/O tests are not a sending entrypoint.

`EMAIL_ENROLLMENT_CUTOFF` is required for every delivery, including the synthetic
test. Use a valid UTC ISO instant `YYYY-MM-DDTHH:mm:ssZ` or with three fractional
digits. Enrollment creation **at or after** that instant qualifies; earlier
creation never qualifies, including retry rows. Missing cutoff, invalid dates,
unknown policy and disabled sending fail closed. No cutoff is chosen by this PR:
an operator must supply the separately approved activation instant. The test only
waives enrollment-date comparison; it cannot waive type/course/template/cutoff,
explicit test authorization, general-disabled or exact-recipient checks.

## Template and migration

`20261230_120000_enrollment_confirmation_email` is additive and idempotent. It
inserts one approved enrollment-trigger row for the exact slug, only if missing;
without that course it does nothing. It neither updates existing templates nor
changes courses/enrollments/send history. Down intentionally retains the row.
Apply with the normal `npm run migrate:deploy` on Staging and, in a separately
approved release, Prod. No migration was applied to a connected DB by this task.
A fresh verified backup is required before a future Prod migration release under
`docs/RELEASE.md`.

The row supplies the stable deduplication identity. Actual subject/body/sender
name are pinned in code from `emails/templates/enrollment-confirmation.approved.md`;
CMS edits cannot substitute another email. Existing approved rows may remain
paused intentionally: migration does not override them. The generic renderer
appends extra Hebrew CTA/footer text; this dedicated renderer deliberately does
not use it. It adds no visible text beyond the approved body. Existing transport
unsubscribe headers remain. `EMAIL_FROM_NAME` is unchanged for other email types;
this one email uses its approved sender display name. Generic Admin preview is
not a delivery proof; use render-only below. The legacy Admin test-send route
returns 403 (404 when its switch is off) and cannot send.

## Exact environment by service

These are future operator instructions, **not applied settings**. `<CUTOFF_UTC>`
is the approved instant; `<RECIPIENT>` is the one approved mailbox. Do not copy
placeholder strings into a service. Web and cron must both receive the new build;
the old cron cannot enforce this policy. Do not enable the old cron.

| Variable | Web during test | Outbox during test | Web later | Outbox later |
| --- | --- | --- | --- | --- |
| `EMAIL_SENDING_ENABLED` | `false` | `false` | `false` | `true` |
| `EMAIL_TEST_SEND_ENABLED` | `false` | `false` | `false` | `false` |
| `EMAIL_ALLOWED_TYPES` | `enrollment-confirmation` | `enrollment-confirmation` | same | same |
| `EMAIL_ENROLLMENT_CUTOFF` | `<CUTOFF_UTC>` | same | same approved instant | same |
| `EMAIL_PROVIDER` | `brevo` | `brevo` | `brevo` | `brevo` |
| `EMAIL_TRANSPORT` | unset | unset | unset | unset |
| `EMAIL_TEST_RECIPIENTS` | unset persistently | unset | unset | unset |
| `BREVO_SYNC_ENABLED` | `false` | `false` | `false` | `false` |
| `WAITLIST_CONVERSION_ENABLED` | `false` | `false` | `false` | `false` |
| `WAITLIST_CONVERSION_TRANSPORT_ENABLED` | `false` | `false` | `false` | `false` |
| `SERVER_URL` | canonical service origin | same site origin | canonical origin | same site origin |

Staging origin: `https://course-hub-private-preview.onrender.com`; Prod origin:
`https://gameofcreation.tech`. Keep matching `NEXT_PUBLIC_SERVER_URL` on web.
Retain existing `BREVO_API_KEY`, verified `EMAIL_FROM_ADDRESS`, `EMAIL_REPLY_TO`,
`EMAIL_LINK_SECRET` and `DATABASE_URL`; never print or paste their secret values.
Do not change global `EMAIL_FROM_NAME`. `EMAIL_ALLOWLIST` may further restrict
regular recipients but cannot allow another type. Web retains its existing
`WAITLIST_ENABLED=true`, canonical `WAITLIST_ORIGIN`, production `RENDER=true`,
`WAITLIST_TRUST_RENDER_PROXY=true`, rate secret and exact reporting exclusions.
No waitlist-intake variables are needed by cron. Keep all other settings intact.

## One-off job: one synthetic copy, no real enrollment access

After a separate approval to actually send, run this exact command as a Render
one-off job on the **updated web build**, with the approved values substituted:

```sh
EMAIL_SENDING_ENABLED=false EMAIL_TEST_SEND_ENABLED=true EMAIL_ALLOWED_TYPES=enrollment-confirmation EMAIL_ENROLLMENT_CUTOFF='<CUTOFF_UTC>' EMAIL_TEST_RECIPIENTS='<RECIPIENT>' npm run email:test-enrollment -- --to '<RECIPIENT>'
```

Only this one-off process receives the test flag/recipient overrides; regular web
and outbox test switches stay off. The CLI verifies the course ID by read-only
slug lookup in `courses`; it never reads/writes enrollments, outbox, send history
or waitlist. Do not pass an arbitrary course ID: optional `--course-id` must
match the resolved slug for sends. The allowlist must contain exactly one entry;
repeated options, multiple recipients, nonallowlisted recipients or general
sending enabled are rejected before course lookup or transport. Missing-name
approved greeting is used, with no test prefix. One provider call, one `to`
recipient and no automatic retries. A timeout/unknown outcome fails; inspect the
provider privately before considering any separately approved rerun. Rerunning
the command is a new send request, not a durable once-ever reservation.

Offline preview, no provider and no DB:

```sh
EMAIL_ALLOWED_TYPES=enrollment-confirmation EMAIL_ENROLLMENT_CUTOFF='<CUTOFF_UTC>' npm run email:test-enrollment -- --render-only --course-id 4 --origin https://gameofcreation.tech
```

The explicit ID is preview-only and must be replaced with the correct Staging
ID there. This prints only approved rendered content and synthetic metadata.
Screenshots/QA steps are retained under the task job `shots/` and registered in
`/srv/ops/qa/t101-enrollment-confirmation.md`.

## Verification

Run `npm run lint`, `npm run typecheck`, `npm run test:unit` with Node 24.22.3.
`tests/enrollment-confirmation.test.mjs` covers cutoff boundaries, every blocked
type and wrong course/template, direct/provider-factory guards, exact approved
copy, singleton test/no retries, worker insert/retry SQL and successful Masa
HTTP intake without enrollment/email writes in disabled/narrow/test states.
`WAITLIST_CONVERSION_ENABLED=true` continues closing intake; conversion dispatch
is blocked even with a no-network injected transport. Browser QA loads only local
HTML, blocks network, and checks exact visible copy, RTL, links and overflow at
390/1280 in light/dark contexts. This does not claim delivery or mail-client QA.

The disposable-local `payload run tests/emails-db.ts` and
`payload run tests/email-suppression-db.ts` entrypoints share
`tests/enrollment-confirmation-db-proof.ts`. It requires a loopback database before Payload initialization and either
APP_ENV=local or the explicitly owner-bound migrated CI proof database. Positive cases use only the
approved slug/key; unrelated mail stays negative. It covers actual PostgreSQL
migration missing-course no-op/replay, concurrent deduplication, historical
retry exclusion, backoff/attempt cap, ambiguous holds/confirmed resend identity,
claim-time races, suppression before/after claim, bounded advisory-lock contention
with a one-connection pool, deadline/deduplication expiry and interrupted sends.
Use a fresh disposable database, never a connected Staging/Prod database.

For the standing isolated VPS check when Render one-off jobs are unavailable,
see [Local worker capture procedure](enrollment-worker-local.md). It restores a
Staging snapshot locally and proves two real worker runs without network delivery.
