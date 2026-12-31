# Masa participant journey — tasks#135

Default-off `MASA_JOURNEY_ENABLED` adds manual date/opening, invited account
creation, correlated Grow/Make settlement and stored-status welcome. Existing
conversion and Grow/Make gates remain mandatory. No environment is changed here.
Outstanding verified receipts still settle with the creation flag off.

## Staging operator journey

1. `GROW_MAKE_REQUIRE_MOBILE=true` was approved on **30.12.2026 at 18:51** for the **Grow/Make consent form only**; waitlist/pre-registration is unchanged.
   After an approved deployment, keep `EMAIL_SENDING_ENABLED=false`, set
   `APP_ENV=staging`, `MASA_JOURNEY_ENABLED=true`, `WAITLIST_CONVERSION_ENABLED=true`,
   `EMAIL_TRANSPORT=capture`, `EMAIL_PROVIDER=log`, an absolute writable
   `EMAIL_CAPTURE_DIR` (`/tmp/kod134-email-capture` is valid for one test run), and no Brevo key. Use sandbox Grow/Make settings, simulator
   off, and `REGISTRATION_OPEN=false`. Keep the existing restricted conversion
   runtime role; owner credentials are refused. If it is absent or lacks grants, use
   the opt-in hosted startup bootstrap described below. Configure consent wording versions,
   exclusions and rate secret using the existing conversion requirements.
2. Pre-register a fresh synthetic `example.com` participant on the Masa waitlist
   BEFORE approving readiness. Retain the same email for the whole journey.
3. In the existing course editor, review the 360 ILS commerce settings, published
   landing, consent and screening. Create/select its live cohort. Current hosted
   CMS is draft, 520 ILS, no dates/consent: these are operator prerequisites, never
   silently rewritten. Review course content and any lessons before publication.
4. Open Admin **Course email previews** (`/admin/email-preview`), then
   **Masa Staging journey → Load captured emails**. Enter the actual course/cohort
   IDs and local operator start/end times. Optionally check **Publish the reviewed
   course**; lessons retain their independent publication and schedule. Click
   **Set dates and open invitations**. This atomically sets matching dates, opens
   48-hour invitations and closes ordinary public checkout. No provider email.
5. In **Masa email gate** above it, enter that cohort ID and approve readiness
   AFTER dates are set. Click **Capture date emails after readiness approval**.
   Load captured emails again; expand the opening record to inspect full text and
   sandboxed HTML. It includes the CMS date/time zone and consent link. The #126
   enrollment cutoff does not apply to pre-registration invitations; all readiness,
   suppression, unsubscribe and durable simulator exclusions still apply.
6. Enter the invited `example.com` email and click **Create one-time invited signup
   link**. Copy its link into a separate private browser with the Staging gate
   session. It expires in five minutes and is single-use. The same invitation check
   and locked identity resolver create the learner with general registration closed;
   no enrollment or draft-preview permission is granted. No Google interaction or
   password is required. Existing accounts are not overwritten.
7. Complete the styled consent form using that same email and the sandbox mobile
   test value. Submit once. Make B receives a server-generated `successUrl` ending
   `/courses/masa-banishima/welcome`. Grow returns to this `successUrl` after the payer clicks **"אישור"**. Map it to Grow's `mapper.successUrl` in the
   existing Make scenario. Allow at least 60 seconds for the enclosing request:
   Make calls now have a 20-second timeout, outside checkout locks.
8. Complete only a separately approved sandbox payment. The redirect alone proves
   nothing. Before verified settlement/enrollment and Make A approval, welcome is
   pending/neutral; afterward it displays success and links to `/learn/<courseId>`.
   The verified callback records evaluated price and converts the original waitlist
   entry once. An active enrollment still obeys ordinary course/lesson visibility.
9. Reload captured emails in Admin to inspect payment confirmation text and HTML.
   If readiness was revoked, capture failed or the journey flag was off at settlement,
   the manual capture button also retries eligible stored confirmations idempotently.
   Captures are private files under `EMAIL_CAPTURE_DIR/masa-journey`, not provider
   sends; export the captures before a free-plan restart/deploy; `/tmp` is ephemeral.

## Scope and copy

Approved #139 subject/body and return-state copy are stored verbatim in
`content/masa-payment-approved-copy.json`, from digital-reality-source
`business/breathing-payment-copy.md`. `journey/payment-copy.ts` binds the existing
capture-only journey templates, using Hebrew `he-IL` dates in `Asia/Jerusalem`.
The 48-hour priority deadline remains a template variable; no transport, expiry,
readiness, status, or environment gate changes. Empty names use the approved greeting.
No email launch is enabled. Return access still requires stored paid evidence.

The date correction replaces only the existing landing date slot with the course
schedule in its time zone. Consent inputs/checkbox layout and duplicate course
back-link removal reuse existing design tokens and approved labels.

## Verification

The **Masa journey gate** GitHub Actions workflow runs on every PR to `develop`
and `main` and on pushes to both branches, including all journey-related changes.
Require the `masa-journey` check before releasing a change touching this flow.
Run locally with Node 24.22.3 and Docker: `bash tests/run-masa-journey.sh`.
It reuses `tests/masa-journey-db.ts` with a disposable Postgres 16 database and
synthetic fixtures; no private Staging dump, credentials or provider connections.
The environment excludes dotenv and inherited secrets; the existing loopback guard
blocks outbound sockets, Make is injected and email is capture-only. It covers
pre-registration before readiness, dates/opening at 21:00 Asia/Jerusalem, date
capture, invited signup, required mobile, one link, settlement, stored paid welcome,
ordinary course access, confirmation capture, duplicate callback and restore. It
also exercises authenticated/anonymous dispatch REST reads against the migration's
`approved_by` column (the former HTTP 500 mapped it as `approved_by_id`).
`ops/qa/masa-journey.cjs` remains the separate component/browser visual proof.

The optional hosted sandbox test is complementary: it verifies the real Make/Grow
mapping and UAT browser forms, never part of CI. The sanitized runner is committed
under `ops/qa/masa-hosted/` and mirrored to
`/srv/codex/projects/_inputs/grow-make/journey/`. See its README for prerequisites,
approval, a fresh run ID, the single-browser entry point and compensating restore.
Do not execute it until the dispatch fix is deployed through the normal approved
release process. This task does not authorize a hosted run or hosted changes.

When tasks#139 approved copy lands, email dates must be in **Hebrew** and show
**21:00** (Asia/Jerusalem). Approved templates replace the previous English TEST placeholders.

## Hosted free-plan activation and restoration

No one-off job, external database connection, persistent disk or weakened runtime
check is required. After a separately approved activation, set
`STAGING_CONVERSION_RUNTIME_BOOTSTRAP=true` on service
`srv-dc3hk5gu01pc73emb7n0`, together with the journey/conversion flags and
`PAYMENT_SIMULATION_ENABLED=false`. The normal `bash staging/start-render.sh`
start command runs migrations, then the seed and bootstrap/listener through
`deployment/with-staging-runtime.mjs`. It provisions `masa_staging_runtime` using
`MIGRATION_DATABASE_URL` (fallback: the validated `DATABASE_URL`), grants ordinary
application DML except protected audit/byte/journal mutations, and connects as
that role. The managed migration principal must own these tables and be able to
create roles. Provisioning is transaction-locked and repeatable; an unmarked
pre-existing role is refused. No owner membership, schema CREATE or TRUNCATE is
granted. Both existing runtime guards remain mandatory. The wrapper removes
`MIGRATION_DATABASE_URL` and sets `ENFORCE_RESTRICTED_DB_ROLE=true` in its child.
The runtime password is derived from `PAYLOAD_SECRET`; preserve that secret
between restarts. Secret rotation requires separately managed role credentials.
Do not enable this switch on any other service. If a valid restricted runtime
already exists, leave the switch unset and retain that connection instead.

Return state uses the authenticated learner's stored records only: **paid** means
an approved, unrefunded Grow/Make payment and active enrollment; **pending** means
confirmation is still absent; **review** means mismatch, failed link creation or
refund or other reconciliation evidence; **failed** means expiry or cancellation without a
paid receipt. Review evidence takes priority over expiry. No course link appears
except in paid. Approved #139 copy is used only within the existing journey gate.

Before opening, the command snapshots course publication/dates, cohort start and
registration mode in its immutable journal. To restore after the test, while the
journey/conversion/capture gates remain enabled, fetch
`GET /admin/api/waitlist-conversion/courses/8` as Admin; POST its `csrf`, a fresh
UUID `commandId` and current `expectedRevision` to the same path plus
`/journey-restore`. Use same-origin headers. This restores the captured state
(including draft/unpublished when originally draft), dates and mode, revokes
readiness, cancels unused invitations/dispatches and archives the offering. The
forward migration permits a restored mode only for archived offerings; archived
offerings no longer override ordinary offering display. New opens can reuse the
retained offering with a fresh revision. A pre-snapshot historical opening cannot
be restored automatically: the command refuses without its snapshot.

Separately restore any operator-edited commerce/consent/content values from the
pre-test export; those precede the opening snapshot. Export captures, then restore
the saved env flags using per-key approved changes. Keep webhook reconciliation
available for outstanding provider links; disabling creation does not cancel a
provider link. Retained residue: synthetic accounts/sessions, cohort, waitlist and
invitation rows, consent/screening evidence, checkout intents, payment/enrollment
records, opening/readiness/audit journals and the runtime role/grants. Nothing in
this command refunds, deletes, revokes paid enrollment or erases provider data.
Unpublishing prevents ordinary access to draft content independently of enrollment.

## Approved copy acceptance (#137)

Short landing heading and FAQ overrides live in `content/masa-short-approved-copy.json`
(source: digital-reality-source `business/breathing-landing-copy-v3.md`). Only
`MASA_SHORT_LANDING_ENABLED` output uses them; existing CMS and flag-off markup
remain intact. `tests/masa-approved-landing.test.mjs` compares flag-off rendered
bytes with the develop baseline across offering states. Hosted GET-only acceptance:
`MASA_COPY_ORIGIN=<staging-origin> MASA_QA_JOB=<job> node ops/qa/masa-approved-copy.cjs`.

After Masa waitlist registration, the thank-you component shows the approved
WhatsApp link (#143); no message is sent. Its single message constant contains one
LF before the canonical course URL. `tests/masa-approved-share.test.mjs` verifies
exact decoded text and Masa-only successful-registration visibility. Hosted QA
uses one synthetic participant and never follows the external WhatsApp link.

Approved-copy QA also includes `ops/qa/masa-approved-share.cjs`: specify
`MASA_QA_JOB` and a single `MASA_REGISTER_EMAIL` in `example.invalid`. It allows
one waitlist POST, then checks the exact href in all four viewport/theme cells
without following it. `ops/qa/masa-return.browser.test.cjs` renders all four stored
payment states with isolated server fixtures. Hosted return verification requires
the existing journey flag; do not activate it or edit CMS as part of copy QA.

## Direct public paid opening — tasks#145 (manual, after release approval)

Use the existing registration workspace, **not** “Set dates and open invitations”
(`journey/open.ts` remains the invited 48-hour path). No command below was run on
hosted data by this change.

1. In Admin **Courses**, locate slug `masa-banishima` and note its actual ID.
   Review/publish the course and landing; set commerce price to **36000 minor ILS**,
   verification policy `intentRequired`, approved consent revision and any required
   screening policy. Keep registration unpaused and reconciliation ready.
   Set the public schedule to **17 January 2027, 21:00 Asia/Jerusalem**
   (`2027-01-17T19:00:00Z`), its reviewed end date/time, dates announced, and
   time zone `Asia/Jerusalem`. Select/create the reviewed live cohort, set its
   matching start time, and record its actual ID. Do not infer the end date.
2. With separate environment/release approval, require `REGISTRATION_OPEN=true`
   so an entirely new Google account can be created (public offering alone does
   not override the Google account-creation gate). Require
   `WAITLIST_CONVERSION_ENABLED=true`, `MASA_JOURNEY_ENABLED=true`,
   `GROW_MAKE_PAYMENTS_ENABLED=true`, `GROW_MAKE_CREATION_ENABLED=true`, valid
   approved Grow/Make production configuration, and checkout closure unset/false.
   Keep `EMAIL_SENDING_ENABLED=false`; enable no transport, batch or sending.
   Retain the restricted runtime role and existing consent/rate/security settings.
3. Open `/admin/waitlist-conversion?course=<actual-course-id>`. If an existing
   offering is active, review it and use **Cancel and close access** before editing;
   never force a priority offering public before expiry. Choose **Back to draft**,
   the actual live cohort, unlimited capacity, then **Next**. Under **Access** select
   **Public registration**, then **Save draft**. Click **Confirm opening**.
   API equivalent: GET `/admin/api/waitlist-conversion/courses/<id>` for `csrf`
   and revision, then same-origin POST `<path>/command` with `action:"save"`,
   `priority:false`, `cohortId:<id>`, `capacity:null`, `recommendedMinimum:null`,
   current `expectedRevision`, fresh UUID `commandId`, and `csrf`. Confirm with
   another POST: `action:"confirm"`, the returned revision and a fresh UUID/CSRF.
4. Verify stored state `public_open`, `priority=false`, `expires_at=null` and a
   non-null `public_opened_at`. Confirm creates no invitations or dispatches.
   Do not preview/prepare/approve an opening batch or run journey-open/capture.
   `conversion/store.ts` checks configured Grow/Make personal-link readiness instead
   of requiring an obsolete static Grow page when creation is enabled.
5. In a private browser, use a Google account never registered on this site.
   Visit `/courses/masa-banishima`, check **360 ₪** and the refund line at both
   buttons and the price FAQ, follow consent and reach Grow/Make payment showing
   **360 ₪**, never 520. Do not complete a real payment for QA. The old waitlist
   URL must return 308 to the course page. After a separately approved payment,
   verify the stored paid screen contains the approved refund sentence.

The approved refund line is a separate immutable copy asset, so existing CMS
journey JSON keys and editor-authored consent wording remain compatible.
