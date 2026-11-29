# Course emails

The portal sends course emails itself. Templates live in **מיילי קורס** (`course-emails`), and every delivery has one row in **יומן שליחת מיילים** (`email-sends`).

## Templates

Each template belongs to a course, has a stable `key`, and is either:

- **מיד אחרי הרשמה** (`enrollment`). Sent to every active enrollment, from any path: Grow webhook, scholarship code, CSV import or admin. Without `notBefore`, the first run after sending is turned on sends it once to every existing enrollment that has none yet (a deliberate catch-up). Set `notBefore` to skip older enrollments. Optional `sendUntil` stops it. Reminders carry a `[[חסר: קישור הזום]]` placeholder and cannot be approved until the Zoom link replaces it.
- **במועד קבוע** (`scheduled`). Sent from `sendAt` until `sendUntil` (default `sendAt` + 12 hours) to everyone enrolled while the window is open. Someone who enrolls late still gets it while the window is open. Once the window closes nothing more is sent, so turning sending on late never sends a backlog of old emails.

Only **מאושר לשליחה** templates send. Approval is rejected while the subject or body is empty, uses an unknown `{{field}}`, has a half-filled button, or contains a `[[...]]` missing-detail marker. Body text is plain: blank lines separate paragraphs, and URLs become links. The available fields are `{{firstName}}`, `{{courseTitle}}`, `{{courseUrl}}` (`/learn/<id>`) and `{{unsubscribeUrl}}`. The admin form shows a live RTL preview with sample data.

Every email is right-to-left and ends with a course-specific unsubscribe footer. Brevo sends also carry `List-Unsubscribe` and one-click headers. `/emails/unsubscribe` confirms with GET and applies with POST, so link scanners cannot unsubscribe anyone. An unsubscribe sets `enrollments.emails_unsubscribed_at`. Course access does not change.

## Delivery

The `tdspace-outbox` cron (every 5 minutes) runs the email pass after the outbox. Delivery is at most once.

- **Claim.** The `(course_email_id, user_id)` unique index is the idempotency key. Each delivery is claimed with one statement that also rechecks, against the database clock at that moment, that the template is approved and its window open, the course is published, and the learner is active, enrolled, not revoked and not unsubscribed. A retry claim also requires `next_attempt_at` to have passed. The window is checked again just before the provider call. If it has closed, the row becomes `expired` and nothing is sent.
- **Outcomes.** Success sets `sent`. A clearly-not-accepted failure (HTTP 429, or a connection refused or DNS failure before the request was sent) retries after 5 and then 10 minutes, up to 3 attempts, then goes `dead`. Other 4xx responses go `dead` at once. **Any ambiguous outcome is held as `unknown` and never retried automatically:** a timeout, a dropped connection, or a 5xx response after Brevo may have accepted the message. A row stuck in `sending` for 15 minutes (a crash mid-send) also becomes `unknown`.
- **Reconciliation.** Open the row in **יומן שליחת מיילים** and look the recipient up in Brevo's transactional log. Then choose **סימון כנשלח** (`sent`, `confirmed_by_admin`) or **שליחה מחדש** (released for one more attempt). The deep health check (`/api/health/deep`) returns 503 while any `unknown` row or stuck `sending` row exists, and reports their counts under `emails`.
- **Brevo idempotency.** Every row has a UUID `idempotency_key`, sent as `headers.idempotencyKey` in the request body. Brevo documents a 30-minute TTL: a repeat with the same key returns `400 duplicate_parameter` and is not sent, and the worker records that as `sent` (`duplicate_idempotency_key`). An admin resend keeps the same key, so it is safe within 30 minutes of the original attempt. After that Brevo no longer deduplicates, which is why ambiguous outcomes are held by default. The mechanism is documented by Brevo (developers.brevo.com, "Idempotency"), but it has not been verified against this account. Check it in the first allowlisted test.
- Each pass sends at most 200 emails. Logs carry only template keys and counts.

## Brevo contact sync must stay off

The separate Brevo contact sync (`BREVO_SYNC_ENABLED`, `BREVO_EVENT_LISTS`, see `docs/integrations.md`) adds contacts to Brevo lists. It is `false` in production (`tdspace-outbox` has `BREVO_SYNC_ENABLED=false` and `BREVO_EVENT_LISTS={}`; the web service sets neither, checked 29.11.2026). Keep it off while the portal sends course emails. If it is ever turned on, its lists must not trigger Brevo automations that email learners, or they will get duplicate emails.

## Rollback

The migration's `down` refuses while any `email-sends` row or unsubscribe record exists, so a rollback cannot erase delivery history or unsubscribes. Export and deliberately clear that data first if a rollback is really needed.

## Settings (web and cron)

| Variable | Purpose |
|---|---|
| `EMAIL_SENDING_ENABLED` | `true` turns the pass on. Default `false`. |
| `EMAIL_PROVIDER` | `log` (default) is a dry run: it computes and renders due emails but records and sends nothing. `brevo` sends for real. |
| `EMAIL_LINK_SECRET` | At least 32 characters, the same value on web and cron. Signs unsubscribe links. Without it the unsubscribe route returns 404. |
| `SERVER_URL` | Portal origin for links (cron too). |
| `BREVO_API_KEY` | Required for `brevo`. |
| `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO` | Optional overrides. The defaults are the approved sender, "מסע בנשימה" <masa@gameofcreation.tech>, with reply-to service@gameofcreation.tech. `gameofcreation.tech` must be authenticated in Brevo (DKIM and DMARC) before real sends. |
| `EMAIL_ALLOWLIST` | Optional comma-separated test recipients. Everyone else is held back and sent to once it is removed, if their windows are still open. |

## Rollout

1. Deploy the web service (runs the migration), then the cron.
2. Seed drafts: `npx payload run emails/seed-masa-cycle2.ts`. It creates the missing templates for `masa-banishima` as drafts and never changes existing ones.
3. Dry run with `EMAIL_SENDING_ENABLED=true`, `EMAIL_PROVIDER=log` and check the `course_emails_run` counts.
4. Test with `EMAIL_PROVIDER=brevo` and `EMAIL_ALLOWLIST=<test address>` against an approved test template.
5. Get the copy approved, approve the templates, remove the allowlist, then pause the matching Smoove automations so nobody gets two copies.
