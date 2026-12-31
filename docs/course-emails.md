## Masa cohort readiness (tasks#126, staged first slice)

The target rule for `masa-banishima` is explicit Admin readiness approval for one
cohort and its exact opening date. `course_cohorts.starts_at` is authoritative and
must match `courses.schedule.startsAt`. Missing or changed dates, disagreement,
or revocation hold delivery until fresh approval; reaching the opening day is
not a prerequisite. Approval never authorizes copy or opens checkout.

This first slice adds readiness evidence and an extra check on manual conversion
dispatch. It deliberately keeps the #101 default-deny transport policy: only the
pinned chronic-dehydration confirmation is allowed. No automatic Masa email is
activated, and old December templates, old pending sends and retries stay blocked.
There is no approval UI or readiness approval endpoint in this slice. Operational
approval must wait for the remaining controls below; the migration approves nothing.

Remaining before automatic Masa delivery: cohort-bound enrollment/template/send
identity; a deployment-fixed enrollment cutoff and separately approved catch-up;
new draft schedules derived from the cohort date with approved copy; dry-run counts
by type (due, blocked, expired) before approval; authenticated approval/revocation
workflow; and gate checks at candidate, claim, retry and final provider boundaries.
Keep fixed send windows, lesson/survey gates, opt-outs, suppression and idempotency.
Unknown/sending deliveries require reconciliation and must never be auto-requeued.
Readiness must become an additional condition, never a bypass of type authorization.

> Current sending policy (tasks#101): default deny. Only the code-pinned
> chronic-dehydration enrollment-confirmation template can send, and only for
> enrollments at or after the configured UTC cutoff. The legacy Admin test-send
> endpoint is closed. Earlier generic mail procedures below do not authorize
> sending. See [current policy and exact commands](enrollment-confirmation.md).

# Course emails

The portal sends course emails itself. Templates live in **מיילי קורס** (`course-emails`), and every delivery has one row in **יומן שליחת מיילים** (`email-sends`).

## Templates

Each template belongs to a course, has a stable `key`, and is either:

- **מיד אחרי הרשמה** (`enrollment`). Sent to every active enrollment, from any path: Grow webhook, scholarship code, CSV import or admin. Without `notBefore`, the first run after sending is turned on sends it once to every existing enrollment that has none yet (a deliberate catch-up). Set `notBefore` to skip older enrollments. Optional `sendUntil` stops it. Session reminders do not include a Zoom link; they tell learners the link will be sent in the WhatsApp group before the session. Opening and closing survey emails link to `/learn/<courseId>/survey`. Signed-in, enrolled learners see the current survey or a waiting page. The waiting page shows the scheduled closing time in Israel time when it is known. The opening survey still appears on course entry.
- **במועד קבוע** (`scheduled`). Sent from `sendAt` until `sendUntil` (default `sendAt` + 12 hours) to everyone enrolled while the window is open. Someone who enrolls late still gets it while the window is open. Once the window closes nothing more is sent, so turning sending on late never sends a backlog of old emails.

Only **מאושר לשליחה** templates send. Approval is rejected while the subject or body is empty, uses an unknown `{{field}}`, has a half-filled button, or contains a `[[...]]` missing-detail marker. Body text is plain: blank lines separate paragraphs, and URLs become links. The available fields are `{{firstName}}`, `{{courseTitle}}`, `{{courseUrl}}` (`/learn/<id>`) and `{{unsubscribeUrl}}`. The admin form shows a live RTL preview with sample data.

On an existing course, admins can preview and then confirm **העתקת סט מיילים לקורס אחר**: templates are copied to the chosen target with a whole-day shift (or a new first-send date), shifted by Israel calendar days while keeping each email's local clock time. The copy creates drafts only, skips and reports keys that already exist on the target, leaves the source untouched and creates no recipients or delivery rows. Dates written as `dd.mm` in a copied body are wrapped in `[[לבדוק ...]]`, so approval stays blocked until the copy is reviewed.

Every email is right-to-left and ends with a course-specific unsubscribe footer. Brevo sends also carry `List-Unsubscribe` and one-click headers. `/emails/unsubscribe` confirms with GET and applies with POST, so link scanners cannot unsubscribe anyone. An unsubscribe sets `enrollments.emails_unsubscribed_at`. Course access does not change.

Admins can add a normalized address to **רשימת חסימת מיילים** (`email-suppressions`) with a reason. An active suppression blocks every course email at claim time in the outbox job, and again immediately before send under a per-address advisory lock, and `latestMarketingOptInByEmail` treats that address as opted out, in the same SQL snapshot as consent and unsubscribe. Clearing a row keeps it for the audit trail (it is never hard-deleted). There is no automatic import from Smoove or Brevo. Deploying the worker change requires an outbox deploy.


## Delivery

The `tdspace-outbox` cron (every 5 minutes) runs the email pass after the outbox. Delivery is at most once. Every run upserts a single `email_job_heartbeats` row (job `outbox`) with its start and finish time, `ok`/`failed` status, error code, dry-run flag and per-template counters. It stores no recipients or message content. `/api/health/deep` returns `lastRun`; in production it is non-ok when no run succeeded in the last 15 minutes, and `EMAIL_SENDING_ENABLED=false` does not relax that requirement. Staging has no outbox cron, so its deep health tolerates a null or stale `lastRun` and overdue outbox rows while still failing on database, migration, email-health, dead-row or storage problems. The admin dashboard shows a red Hebrew banner (`משימת המיילים לא רצה מאז …`) when the job is stale or the last run failed.

### Capture transport (local/staging only)

`EMAIL_TRANSPORT=capture` is an **explicit local or staging decision**, never a production setting. It writes one JSON file per rendered email under the absolute `EMAIL_CAPTURE_DIR` (directory `0700`, files `0600`, written via an exclusive temporary file renamed inside the same directory). Capture holds only synthetic content and synthetic recipients such as `capture-test@example.invalid`: do not put real learner data in it. **Nothing leaves the server** — no Brevo request, no fetch, no SMTP, no logging of recipients or content. A capture-specific config error (a nonempty `EMAIL_TRANSPORT` with invalid capture settings) fails the worker with `CONFIG_INVALID` before any reader or outbox work. Other, legacy email config errors keep their original behavior and are still reported after the outbox pass.

Capture is validated when the config is read even if `EMAIL_SENDING_ENABLED=false` (disabled still sends nothing), at Node.js server boot, and at config load: unsafe capture config aborts Next startup with a configuration error and a nonzero process exit (Next 16 may log its Ready banner or briefly bind before the config loads, so no pre-listen/Ready guarantee is made). instrumentation.ts also asserts the same guard at Node runtime. It is refused when `APP_ENV=production`, and when `NODE_ENV=production` without an explicit `APP_ENV=local` or `APP_ENV=staging`. It is also refused with `EMAIL_PROVIDER=brevo`, any non-empty `BREVO_API_KEY`, or a missing/non-absolute `EMAIL_CAPTURE_DIR`; no provider credential is needed. When sending is enabled, `EMAIL_LINK_SECRET` and an HTTP(S) `SERVER_URL` are still required for signed unsubscribe links; HTTP is permitted for capture. A write failure is retried by the worker and reports only a fixed error code, never a path or content.

### Daily-email gate (requiresLesson)

A daily email (key matching `/^day-[1-9]\d*$/`) or an email with `requiresLesson` set will be **held** until a released same-course lesson is available:

- **`requires_lesson_id` is set**: the email waits for that specific lesson to be released (state=`published`, and `publish_at` is `NULL` or in the past). A draft or future‑dated lesson does **not** count – the email stays held until the lesson is published.
- **`requires_lesson_id` is unset + key is day‑N**: the email is held because no linked recording is specified. The job retries on the next cron tick. If the window ends before a lesson is released, no `email_sends` row is created (this is not a suppression `skipped` send).
- **Welcome, reminder, opening‑survey**: these are ungated unless `requires_lesson_id` is explicitly set.
- **Closing survey**: held unless the course's closing survey toggle (`surveyClosingEnabled`) is explicitly on, in addition to the lesson gate above. This prevents the closing email from leading learners to a closed survey. Enabling the toggle after `sendUntil` (or the 12-hour window) does not revive the email.
- **Claim recheck**: the eligibility SQL rechecks the lesson release and the closing-survey toggle at claim time, so a change between the batch read and the claim prevents the send.
- **Window closes**: if the send window closes while the lesson is still not released, the email is simply not sent; no `email_sends` row is created.

Non‑day‑N emails without `requiresLesson` are unaffected by the lesson gate.

### Releasing a held day-N email

The admin course overview warns for every day-N template without a linked recording lesson. To release it: publish the recording lesson in the same course, then link it in the template's `requiresLesson` field. There is no automatic link. Fixing the link does not bypass approval or an already-closed send window.

- **Claim.** The `(course_email_id, user_id)` unique index is the idempotency key. Each delivery is claimed with one statement that also rechecks, against the database clock at that moment, that the template is approved and its window open, the course is published, and the learner is active, enrolled, not revoked, not unsubscribed and, when `EMAIL_ALLOWLIST` is set, allowlisted. A retry claim also requires `next_attempt_at` to have passed. The same statement returns the recipient address and name, the allowlist decision, the template subject, body and button, the course title and the deadline; delivery renders and sends from those values only, never from the earlier batch read. The window is checked again, against that returned deadline, just before the provider call. If it has closed, the row becomes `expired` and nothing is sent.
- **Outcomes.** Success sets `sent`. A clearly-not-accepted failure (HTTP 429, or a connection refused or DNS failure before the request was sent) retries after 5 and then 10 minutes, up to 3 attempts, then goes `dead`. Other 4xx responses go `dead` at once. **Any ambiguous outcome is held as `unknown` and never retried automatically:** a timeout, a dropped connection, or a 5xx response after Brevo may have accepted the message. A row stuck in `sending` for 15 minutes (a crash mid-send) also becomes `unknown`.
- **Reconciliation.** Open the row in **יומן שליחת מיילים** and look the recipient up in Brevo's transactional log (filter by the recipient address and the `course-<id>` / template-key tags).
  - **Delivered:** choose **סימון כנשלח**. The row becomes `sent` (`confirmed_by_admin`).
  - **Not delivered:** tick **בדקתי ביומן השליחה של Brevo: המייל הזה לא נמסר ללומד**, then choose **שליחה מחדש**. The row is released for one more attempt with the same idempotency key. Releasing an `unknown` row after the first 25 minutes is refused (HTTP 409) without that confirmation.
  - **Within 25 minutes of the first attempt** (`firstAttemptedAt`), **שליחה מחדש** may be used without the confirmation, because Brevo still deduplicates the key (30-minute TTL, 5 minutes of margin for the 5-minute cron). Such a release records `dedupeUntil`; if the cron has not retried it by then, it returns to `unknown` (`resend_window_passed`) and needs the confirmation.
  - **Uncertainty is sticky.** A row that was ever `unknown` carries `deliveryUncertain` (ייתכן שהמשלוח המקורי נמסר) until an admin marks it sent or confirms non-delivery. If an unconfirmed resend is then rejected by Brevo or exhausts its retries, the row goes `dead` but stays uncertain: resending it outside the 25-minute window still needs the confirmation, and deep health counts it with the `unknown` rows.
  - A `dead` row that was never uncertain was refused by Brevo every time, so it can be resent without the confirmation.
  - Every resolution stores the admin (`resolvedBy`), the time (`resolvedAt`) and whether non-delivery was confirmed (`resendConfirmedNotDelivered`).
  - The deep health check (`/api/health/deep`) returns 503 while any `unknown` row or stuck `sending` row exists, and reports their counts under `emails`.
- **Brevo idempotency.** Every row has a UUID `idempotency_key`, sent as `headers.idempotencyKey` in the request body. Brevo documents a 30-minute TTL: a repeat with the same key returns `400 duplicate_parameter` and is not sent, and the worker records that as `sent` (`duplicate_idempotency_key`). An admin resend keeps the same key, so it is safe within 30 minutes of the original attempt. After that Brevo no longer deduplicates, which is why ambiguous outcomes are held by default and a later resend needs the admin's confirmation that the message was not delivered. The mechanism is documented by Brevo (developers.brevo.com, "Idempotency"), but it has not been verified against this account. Check it in the first allowlisted test.
- Each pass sends at most 200 emails. Logs carry only template keys and counts.

## Brevo contact sync must stay off

The separate Brevo contact sync (`BREVO_SYNC_ENABLED`, `BREVO_EVENT_LISTS`, see `docs/integrations.md`) adds contacts to Brevo lists. It is `false` in production (`tdspace-outbox` has `BREVO_SYNC_ENABLED=false` and `BREVO_EVENT_LISTS={}`; the web service sets neither, checked 29.11.2026). Keep it off while the portal sends course emails. If it is ever turned on, its lists must not trigger Brevo automations that email learners, or they will get duplicate emails.

## Rollback

The migration's `down` refuses while any `email-sends` row or unsubscribe record exists, so a rollback cannot erase delivery history or unsubscribes. It first takes `ACCESS EXCLUSIVE` locks on `email_sends` and `enrollments` inside the migration transaction, so the worker or an unsubscribe cannot add history between the check and the drop (the app waits on those tables until the rollback commits). Export and deliberately clear that data first if a rollback is really needed.

## Settings (web and cron)

| Variable | Purpose |
|---|---|
| `EMAIL_SENDING_ENABLED` | `true` turns the pass on. Default `false`. |
| `EMAIL_PROVIDER` | `log` (default) is a dry run: it computes and renders due emails but records and sends nothing. `brevo` sends for real. |
| `EMAIL_LINK_SECRET` | At least 32 characters, the same value on web and cron. Signs unsubscribe links. Without it the unsubscribe route returns 404. |
| `SERVER_URL` | Portal origin for links (cron too). |
| `BREVO_API_KEY` | Required for `brevo`. |
| `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME` | Optional overrides. The defaults are the approved sender, "מסע בנשימה" <masa@gameofcreation.tech>. `gameofcreation.tech` must be authenticated in Brevo (DKIM and DMARC) before real sends. |
| `EMAIL_REPLY_TO` | Optional override. The default is Aharon's general course mailbox, the.digital.reality.space@gmail.com. Set it to an empty value to send without a `replyTo` (replies then go to the sender address). The admin preview shows the sender and the reply-to (`reply-to: none` when empty). |
| `EMAIL_ALLOWLIST` | Optional comma-separated test recipients. Everyone else is held back and sent to once it is removed, if their windows are still open. |
| `EMAIL_TRANSPORT` | Unset/empty keeps log/Brevo behavior. `capture` is an explicit local/staging-only decision and writes synthetic emails to disk; refused in production. See [Capture transport](#capture-transport-localstaging-only). |
| `EMAIL_CAPTURE_DIR` | Absolute directory for `capture` output; required and validated only when `EMAIL_TRANSPORT=capture`. |


## Test send

The admin email preview has a **שליחת ניסיון** button. It renders the template with the same `renderEmail` helper and footer as a real send, prefixes the subject with `[ניסיון] `, and delivers it to **one** address: the signed-in admin's own email, or an address listed in `EMAIL_TEST_RECIPIENTS`. The form is a dropdown; the server rejects any other address with 403. Draft templates can be test-sent. A test send never writes `email-sends`, never uses `EMAIL_ALLOWLIST`, and never changes idempotency or real-send state. It only writes an audit row in `email-test-sends` (template, admin, recipient, time, provider id).

| Variable | Purpose |
|---|---|
| `EMAIL_TEST_SEND_ENABLED` | `true` turns the button and route on. Default `false` (unset is off). Independent of `EMAIL_SENDING_ENABLED`. When off, the route returns 404 and merging this feature sends nothing. |
| `EMAIL_TEST_RECIPIENTS` | Optional comma-separated extra recipients. The signed-in admin's address is always allowed when the flag is on. |

Test sends use `SERVER_URL` (or `NEXT_PUBLIC_SERVER_URL`) and the template’s actual course ID for `{{courseUrl}}`. An absent or invalid HTTP(S) origin returns 503 before sending. Test unsubscribe links point to the bare `/emails/unsubscribe` route and cannot unsubscribe anyone.

Rate limit: 5 test sends per admin per 10 minutes (pending, sent, failed and unknown all count). The audit status is `sent` on success, `failed` only for a clear provider rejection, and `unknown` for a timeout, network error, 5xx or thrown error; a `pending` row older than 5 minutes appears as «לא הוכרע» (`unresolved`) in a separate read-only display column, not as a stored or filterable status, and is never written. `EMAIL_PROVIDER=log` (the default) is a dry run and shows «נשלח (סימולציה)». A real test, including one to ron.coen@gmail.com, needs Aharon's approval and the flag set in the Render dashboard; this change does not set it.

## Copy-approval dry run

Admins have **תצוגה מקדימה של מיילי קורס** at `/admin/email-preview` (linked from the dashboard). It calls the read-only `/admin/api/email-course-preview` endpoint, which prepares and displays every course email exactly as the outbox would render it: real subject (no `[ניסיון] ` prefix), the configured sender and reply-to, the `renderEmail` HTML and text, `{{courseUrl}}` from `courseUrl(origin, courseId)`, and the bare unsigned `{origin}/emails/unsubscribe`. Only a synthetic first name (`נועה`) is used; no learner data is read. Drafts are included, and no template, survey, enrollment or delivery data is written.

The admin form accepts a course id or the slug `masa-banishima`, and an optional HTTP(S) origin. With no origin the server uses `SERVER_URL`, then `NEXT_PUBLIC_SERVER_URL`. A missing or invalid origin returns 503 with no previews. Setting the origin to `https://gameofcreation.tech` lets staging render **production links** for the approval packet without writing to production or using staging's onrender URL. If the course exists, its real id and title are used and its CMS templates (including drafts) are the source; otherwise, for the masa slug, the in-repo `emails/masa-cycle2.ts` texts are rendered read-only with course id 1 (or the id supplied by the caller). Staging has no masa course yet, so the seed fallback works without running `npx payload run emails/seed-masa-cycle2.ts`. That optional seed only creates missing drafts and never changes existing templates; the dry run does not run it.

**Nothing is sent.** The dry run does not check `EMAIL_SENDING_ENABLED` and never calls an email provider (Brevo included) under any flag combination, even `EMAIL_SENDING_ENABLED=true` with `EMAIL_PROVIDER=brevo`. It writes nothing: no `email-sends`, no `email-test-sends`, no templates. Unit tests install a throwing `fetch` spy and assert zero provider calls. Template copy is unchanged by this path; Chief can send the displayed texts to Aharon for the 3.12 approval.

## Rollout

1. Deploy the web service (runs the migration), then the cron.
2. Seed drafts: `npx payload run emails/seed-masa-cycle2.ts`. It creates the missing templates for `masa-banishima` as drafts and never changes existing ones.
3. Dry run with `EMAIL_SENDING_ENABLED=true`, `EMAIL_PROVIDER=log` and check the `course_emails_run` counts.
4. Test with `EMAIL_PROVIDER=brevo` and `EMAIL_ALLOWLIST=<test address>` against an approved test template.
5. Get the copy approved, approve the templates, remove the allowlist, then pause the matching Smoove automations so nobody gets two copies.

S5 delivery receipts and global suppression handling: see [Brevo delivery webhook](brevo-delivery-webhook.md); activation requires owner approval and remains off by default.

## Rendering color ownership (CHI-9 b2)

`app/tokens.css` owns the standalone shell palette and the fixed `--email-*`
roles. `emails/color-tokens.ts` is the small typed numeric adapter for inline
email styles: email clients cannot reliably resolve CSS variables. Its link,
button, button text, background, surface, text, divider and muted roles preserve
the original purple email appearance, independently of the website theme.
Tests compare every adapter value both to an independent base literal and to
its resolved CSS role; actual rendered HTML/text/subjects must also equal base.

The standalone unsubscribe renderer imports `app/email-page-tokens.generated.ts`.
This checked-in **generated build artifact** contains only the shared default
root and font faces, compiled from `app/tokens.css` by `npm run tokens:embed`.
It is not an editable palette owner. `prebuild`, `predev` and unit tests reject
stale output. Run that command after changing the shared owner and include the
artifact in the same review. A normal TypeScript string import works in Node,
Next webpack SSR and standalone deployment, without a CSS loader, runtime file
reads, source-file tracing dependencies, or an external stylesheet request.
The offline QA bundles and imports the actual renderer to test this contract.
Only the default shared root is embedded so the unsubscribe page keeps its
original explicit and automatic theme cascade, including focus and hover rules.
Its existing self-hosted fonts and mark still load normally.

`tests/fixtures/b2/*.ts.txt` freeze the actual two renderer sources at
`8738c107206f1a12ec40bfa2380340c906d18c37`. These literal-bearing evidence inputs
are not production consumers. The shared AST color ratchet has zero allowances
for both migrated consumers; numeric literals belong in the adapter/shared
owner only. No sending or unsubscribe action is needed to exercise rendering.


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

### Masa operational gate (tasks#126, third slice)

`EMAIL_MASA_ENABLED` defaults off and independently authorizes only cohort-qualified Masa course templates. It does not authorize conversion or alter #101. `EMAIL_SENDING_ENABLED` remains the emergency stop. No service variables are changed by this PR.

The small operator panel is in **Admin → Course email preview → Masa email gate**. Supply the cohort ID, inspect **Dry run**, approve or revoke readiness. GET/POST `/admin/api/masa-email-gate/:id` require an enabled Admin session and same-origin fetch metadata (POST also requires the exact configured SERVER_URL Origin). Actor IDs and timestamps come from the session/database, never the request body. Readiness history and the latest 20 audit operations appear in the dry run. Existing Course emails remains the separate copy approval surface.

Current cohort means the **single** Masa cohort whose non-null start equals the course start. New enrollment inserts atomically acquire immutable membership through a database trigger; absent/ambiguous dates leave the enrollment unbound and email-blocked instead of guessing. Durable simulator-provenance enrollments bypass real-cohort binding and remain excluded from email at all existing boundaries, preserving simulator settlement when dates are absent. There is no inferred membership or enrollment backfill. This preserves existing coupon/payment enrollment behavior while failing closed for email. Unbound enrollments are never retroactively backfilled. An existing course enrollment is not automatically moved to a later cohort.

The first successful readiness approval **after deployment** fixes that cohort's enrollment cutoff to the database timestamp of that operation. Cutoff and approval share one database clock instant sampled after acquiring the course lock; enrollment binding serializes on that same lock. Reapproval never moves it. This is intentionally stricter than a migration-time cutoff, which could precede deployment: all pre-approval enrollments remain blocked, even if they already belong to the cohort. There is no catch-up operation. Approving readiness neither enqueues work nor changes template windows. Migration/bootstrap records a fixed installation marker only, with no approval, binding backfill, or queue mutation. A database without an active Admin has no marker and remains fail-closed until privileged bootstrap can record one.

Draft source is supplied as JSON, one template per operation: `{"key":"welcome","subject":"<Admin source>","body":"<Admin source>","trigger":"enrollment","offsetHours":0,"windowHours":12}`. Optional `requiresLesson` is a same-course lesson ID. Times derive from the matching cohort start plus offsetHours, with a fixed windowHours duration. Source is never generated, copied from December templates, or auto-approved. Drafts get a unique `cohort-ID-logical-key` physical identity; the logical key still controls day-N and closing-survey gates. Only dates/schedules in 2027 or later qualify. Create a new draft key for another window; readiness approval does not extend it.

Dry-run counts partition all course enrollments per bound template into due, blocked, expired. Due is prospective (ignores readiness approval only), preserving template approval, membership/cutoff, content, suppression, simulator and retry gates. Before the first readiness approval there is no cutoff, so all existing enrollments are blocked. Expired windows count all course enrollments as expired; already delivered and other-cohort/legacy members count as blocked for open windows. Counts are an operator snapshot, not an enqueue promise.

Candidate selection, initial claim, retry claim and the final provider transaction all recheck cohort readiness and the fixed cutoff. Final submission shares the existing course readiness advisory lock with date invalidation/revocation. Qualified send binding is created atomically by the insert trigger. Existing suppression/address locks, opt-out, learner/course visibility, lesson and survey gates, attempts and template/user idempotency remain. Legacy unbound or pre-cutoff Masa work is never sent/requeued/deleted; legacy interrupted Masa sending rows remain held unchanged, and legacy Masa resend reconciliation is disabled. New post-cutoff bound interrupted sends remain visible in health, recover to unknown, and use existing actor/time-stamped reconciliation with the existing provider non-delivery confirmation rule. Other courses retain existing recovery. Unknown/sending require human reconciliation; no automatic catch-up is supplied.

Pragmatic trade-off: reuse the existing worker, Course emails editor and retained waitlist audit rather than add a second scheduler, CMS entity or bulk generator. JSON source input is deliberately plain for a course with tens of participants. Hosted current CMS/ACL verification and explicit release/activation approval remain mandatory before release.
