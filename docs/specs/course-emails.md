# Spec: portal course emails for מסע בנשימה cycle 2 (Option B)

Status: building on `feat/course-emails`. Not merged and not deployed. Sending is off by default.

**Smoove is off.** Aharon had automations 280069 and 280071 paused at about 19:15 on 29.11.2026. There is no Smoove fallback. Until the portal sends, new payers get no welcome email (they still get the Grow receipt and the WhatsApp redirect).

## Daily-email gate (requiresLesson)

- A daily email (key matching `/^day-[1-9]\d*$/`) or an email with `requiresLesson` set waits for a released same-course lesson before it may send.
- If `requires_lesson_id` is set: only that specific lesson, and only if it belongs to the same course and is released (`state=`published` and `publish_at` is `NULL` or in the past). Draft or future `publish_at` does not count.
- If the key is day‑N and `requires_lesson_id` is unset: HOLD. The job retries next tick. If the window ends first, no `email_sends` row is created (not a suppression `skipped` send).
- Welcome, reminder, opening-survey, closing-survey stay ungated unless `requires_lesson_id` is set.
- The claim/eligibility SQL rechecks the lesson release, so a lesson cannot be unpublished between the batch read and the claim and still go out.

## Decisions

- **Provider: Brevo**, through the transactional API (`POST /v3/smtp/email`). The free plan allows 300 emails a day. Cycle 2 needs about 50 × 17 emails over 8 days, with a peak of about 150 a day (welcome backlog, then daily plus reminder). It needs no paid plan, and the earlier decision (1, 16) already chose Brevo. The free plan may add Brevo branding to emails. Removing it requires a paid plan, which needs Aharon's approval.
- **Sender domain: `gameofcreation.tech`**, the only domain of Aharon's that the team knows. Its DNS is hosted by Hostinger (NS `*.dns-parking.com`). It has no SPF and no DMARC record today. The records come from Brevo's domain-authentication screen: a `brevo-code` TXT, two DKIM CNAMEs (`brevo1._domainkey`, `brevo2._domainkey`) and `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:<address>`. **Sender approved by Aharon:** `"מסע בנשימה" <masa@gameofcreation.tech>`, the config default (overridable by env). **Reply-to: `the.digital.reality.space@gmail.com`** (Aharon's general course mailbox), the config default. An explicitly empty `EMAIL_REPLY_TO` sends without a reply-to.
- **Scheduling happens in the portal**, not at the provider. The existing `tdspace-outbox` cron (`*/5 * * * *`) runs an email pass over `course-emails` templates and records each delivery in `email-sends`, unique per (template, learner). This gives at-most-once delivery, a per-recipient log, automatic catch-up for late enrollees, admin preview and pause, and no dependence on provider features.
- **Welcome catch-up is deliberate.** The welcome template has no `notBefore`, so the first run after sending is turned on sends it once to every active enrollment without a welcome row, including everyone who enrolled while Smoove was paused. Scheduled emails still follow their windows and never send a backlog. Check the enrollment list first: admin and test enrollments get the welcome too.
- **Ambiguous sends are held, not retried.** Timeouts, dropped connections and 5xx responses become `unknown` for admin reconciliation and fail the deep health check. Only 429 and connect failures retry. Brevo's idempotency key (30-minute TTL) is sent too. Eligibility, approval and the window are rechecked at claim, and the window again at send. Brevo contact sync stays off.
- **Welcome on enrollment** works by reconciliation, not a hook. Every enrollment path writes SQL directly (Grow intake, scholarship coupon, CSV import, admin), so a Payload hook would miss most of them. The pass picks up any active enrollment that has no welcome row within 5 minutes.
- **Surveys: use the built-in pre/post survey** (`docs/course-surveys.md`). Opening and closing email buttons use `{{courseUrl}}/survey` to reach `/learn/<courseId>/survey`. The route requires sign-in and enrollment. If no survey form is currently shown, the page links back to the course with a generic message and no date. Each stage has its own admin toggle: opening (`surveyEnabled`) and closing (`surveyClosingEnabled`), both draft by default. The before survey shows on entry when its toggle is active, including when the learner opens a lesson link (which redirects to the course page until the before survey is resolved). The after survey shows when its toggle is active (after the opening survey is resolved, if opening is also active); lesson completion does not open it. The survey supports up to 20 questions, either 1–5 scales or free text, with at least one scale. It can hold the Smoove form questions if they are of those types; nobody has read forms 627083/628061. Turning a survey stage on and entering the questions is an admin step. When the before survey is required, a learner who never answered it must answer it before the after survey.

- **Test sends** render `{{courseUrl}}` from the configured HTTP(S) portal origin (`SERVER_URL`, then `NEXT_PUBLIC_SERVER_URL`) and the template’s course ID. Missing or invalid origin returns 503. The test unsubscribe link is unsigned and does not change enrollment preferences.
- **Copy-approval dry run** (`/admin/email-preview`, endpoint `/admin/api/email-course-preview`) renders every course email with the real subject, sender, links and `renderEmail` HTML/text, but with a synthetic first name only. It works with sending off or on, never calls a provider (including Brevo), and never writes sends, audit rows, templates or survey data. Drafts and the read-only `emails/masa-cycle2.ts` seed copy are previewable so staging can prepare Aharon's 3.12 approval packet; an explicit origin such as `https://gameofcreation.tech` renders production links without touching production. This does not change template copy.

## Flows (seeded as drafts by `emails/seed-masa-cycle2.ts`)

| key | When (Israel time) | Window | Copy source |
|---|---|---|---|
| welcome | on enrollment | until 14.12 23:00 | new draft |
| opening-survey | 7.12 12:00 | until 13.12 21:00 (catch-up) | new draft |
| day-1 … day-7 | 8.12–14.12 08:00 | 12h | Courses handoff (approved for Smoove) |
| reminder-1 … reminder-7 | 7.12–13.12 20:30 | until 21:00 | draft; no Zoom link — the email says the link will be sent in the WhatsApp group |
| closing-survey | 14.12 12:00 | until 21.12 12:00 | new draft; the after survey opens by date at the same time |

## Timeline (no fallback)

- As soon as possible: Aharon creates the Brevo account and DNS records (on hold until he answers). Codex review, PR, CI.
- Next: merge and deploy with sending off. Seed drafts. Dry run in production (`EMAIL_PROVIDER=log` shows the welcome catch-up count). Real test sends to the allowlisted test address. Aharon approves the welcome copy first.
- Then: approve the welcome and remove the allowlist. Every enrollee so far gets one welcome, and new enrollees get theirs within 5 minutes.
- By 6.12: approve the opening-survey, daily, reminder and closing emails. Reminders do not need a Zoom link; Aharon sends it in the WhatsApp group.
- 7.12: opening survey 12:00, reminder 20:30, session 21:00.

If Brevo or DNS is not ready in time, there is no automatic alternative. The interim option is a manual send by Aharon from his own mailbox, which is his decision.

## Open items needing Aharon

Copy approval; survey questions; MASA50 paid test; test recipient address; approval to turn sending on.
