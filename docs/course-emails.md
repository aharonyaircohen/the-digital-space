# Course emails

The portal sends course emails itself. Templates live in **מיילי קורס** (`course-emails`), and every delivery has one row in **יומן שליחת מיילים** (`email-sends`).

## Templates

Each template belongs to a course, has a stable `key`, and is either:

- **מיד אחרי הרשמה** (`enrollment`). Sent to every active enrollment, from any path: Grow webhook, scholarship code, CSV import or admin. Without `notBefore`, the first run after sending is turned on sends it once to every existing enrollment that has none yet (a deliberate catch-up). Set `notBefore` to skip older enrollments. Optional `sendUntil` stops it.
- **במועד קבוע** (`scheduled`). Sent from `sendAt` until `sendUntil` (default `sendAt` + 12 hours) to everyone enrolled while the window is open. Someone who enrolls late still gets it while the window is open. Once the window closes nothing more is sent, so turning sending on late never sends a backlog of old emails.

Only **מאושר לשליחה** templates send. Approval is rejected while the subject or body is empty, uses an unknown `{{field}}`, has a half-filled button, or contains a `[[...]]` missing-detail marker. Body text is plain: blank lines separate paragraphs, and URLs become links. The available fields are `{{firstName}}`, `{{courseTitle}}`, `{{courseUrl}}` (`/learn/<id>`) and `{{unsubscribeUrl}}`. The admin form shows a live RTL preview with sample data.

Every email is right-to-left and ends with a course-specific unsubscribe footer. Brevo sends also carry `List-Unsubscribe` and one-click headers. `/emails/unsubscribe` confirms with GET and applies with POST, so link scanners cannot unsubscribe anyone. An unsubscribe sets `enrollments.emails_unsubscribed_at`. Course access does not change.

## Delivery

The `tdspace-outbox` cron (every 5 minutes) runs the email pass after the outbox. Delivery is at most once. The `(course_email_id, user_id)` unique index is the idempotency key, and the row is committed as `sending` before the provider call. A row stuck in `sending` (a crash mid-send) is never retried automatically, so check it in the provider log. HTTP 429, 5xx responses and network errors retry after 5 and then 10 minutes, up to 3 attempts. Other failures are final (`dead`). Each pass sends at most 200 emails. Logs carry only template keys and counts.

## Settings (web and cron)

| Variable | Purpose |
|---|---|
| `EMAIL_SENDING_ENABLED` | `true` turns the pass on. Default `false`. |
| `EMAIL_PROVIDER` | `log` (default) is a dry run: it computes and renders due emails but records and sends nothing. `brevo` sends for real. |
| `EMAIL_LINK_SECRET` | At least 32 characters, the same value on web and cron. Signs unsubscribe links. Without it the unsubscribe route returns 404. |
| `SERVER_URL` | Portal origin for links (cron too). |
| `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO` | Required for `brevo`, except reply-to. The sender domain must be authenticated in Brevo (DKIM and DMARC). |
| `EMAIL_ALLOWLIST` | Optional comma-separated test recipients. Everyone else is held back and sent to once it is removed, if their windows are still open. |

## Rollout

1. Deploy the web service (runs the migration), then the cron.
2. Seed drafts: `npx payload run emails/seed-masa-cycle2.ts`. It creates the missing templates for `masa-banishima` as drafts and never changes existing ones.
3. Dry run with `EMAIL_SENDING_ENABLED=true`, `EMAIL_PROVIDER=log` and check the `course_emails_run` counts.
4. Test with `EMAIL_PROVIDER=brevo` and `EMAIL_ALLOWLIST=<test address>` against an approved test template.
5. Get the copy approved, approve the templates, remove the allowlist, then pause the matching Smoove automations so nobody gets two copies.
