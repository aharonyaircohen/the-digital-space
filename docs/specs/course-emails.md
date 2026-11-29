# Spec: portal course emails for מסע בנשימה cycle 2 (Option B)

Status: building on `feat/course-emails`. Not merged and not deployed. Sending is off by default.

**Smoove is off.** Aharon had automations 280069 and 280071 paused at about 19:15 on 29.11.2026. There is no Smoove fallback. Until the portal sends, new payers get no welcome email (they still get the Grow receipt and the WhatsApp redirect).

## Decisions

- **Provider: Brevo**, through the transactional API (`POST /v3/smtp/email`). The free plan allows 300 emails a day. Cycle 2 needs about 50 × 17 emails over 8 days, with a peak of about 150 a day (welcome backlog, then daily plus reminder). It needs no paid plan, and the earlier decision (1, 16) already chose Brevo. The free plan may add Brevo branding to emails. Removing it requires a paid plan, which needs Aharon's approval.
- **Sender domain: `gameofcreation.tech`**, the only domain of Aharon's that the team knows. Its DNS is hosted by Hostinger (NS `*.dns-parking.com`). It has no SPF and no DMARC record today. The records come from Brevo's domain-authentication screen: a `brevo-code` TXT, two DKIM CNAMEs (`brevo1._domainkey`, `brevo2._domainkey`) and `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:<address>`. **Sender approved by Aharon:** `"מסע בנשימה" <masa@gameofcreation.tech>`, the config default (overridable by env). **Reply-to: not decided.** There is no default; without `EMAIL_REPLY_TO` the email carries no reply-to and replies go to the sender address. Aharon must choose one (his personal email or a forwarded domain mailbox) before sending is turned on. The domain's MX points to the domain itself (the VPS), so whichever address is chosen on this domain must be confirmed to receive mail.
- **Scheduling happens in the portal**, not at the provider. The existing `tdspace-outbox` cron (`*/5 * * * *`) runs an email pass over `course-emails` templates and records each delivery in `email-sends`, unique per (template, learner). This gives at-most-once delivery, a per-recipient log, automatic catch-up for late enrollees, admin preview and pause, and no dependence on provider features.
- **Welcome catch-up is deliberate.** The welcome template has no `notBefore`, so the first run after sending is turned on sends it once to every active enrollment without a welcome row, including everyone who enrolled while Smoove was paused. Scheduled emails still follow their windows and never send a backlog. Check the enrollment list first: admin and test enrollments get the welcome too.
- **Ambiguous sends are held, not retried.** Timeouts, dropped connections and 5xx responses become `unknown` for admin reconciliation and fail the deep health check. Only 429 and connect failures retry. Brevo's idempotency key (30-minute TTL) is sent too. Eligibility, approval and the window are rechecked at claim, and the window again at send. Brevo contact sync stays off.
- **Welcome on enrollment** works by reconciliation, not a hook. Every enrollment path writes SQL directly (Grow intake, scholarship coupon, CSV import, admin), so a Payload hook would miss most of them. The pass picks up any active enrollment that has no welcome row within 5 minutes.
- **Surveys: use the built-in pre/post survey** (`docs/course-surveys.md`). Emails deep-link to `/learn/<courseId>`. The before survey shows on entry. The after survey opens on course completion or, new on this branch, from the course's **פתיחת סקר הסיום לכל הלומדים** date (`surveyAfterOpensAt`). The seed sets it to 14.12 12:00 if it is empty. The survey supports up to 20 questions, either 1–5 scales or free text, with at least one scale. It can hold the Smoove form questions if they are of those types; nobody has read forms 627083/628061. Turning the survey on and entering the questions is an admin step. When the before survey is required, a learner who never answered it must answer it before the after survey.

## Flows (seeded as drafts by `emails/seed-masa-cycle2.ts`)

| key | When (Israel time) | Window | Copy source |
|---|---|---|---|
| welcome | on enrollment | until 14.12 23:00 | new draft |
| opening-survey | 7.12 12:00 | until 13.12 21:00 (catch-up) | new draft |
| day-1 … day-7 | 8.12–14.12 08:00 | 12h | Courses handoff (approved for Smoove) |
| reminder-1 … reminder-7 | 7.12–13.12 20:30 | until 21:00 | new draft, blocked on the Zoom link |
| closing-survey | 14.12 12:00 | until 21.12 12:00 | new draft; the after survey opens by date at the same time |

## Timeline (no fallback)

- As soon as possible: Aharon creates the Brevo account and DNS records (on hold until he answers). Codex review, PR, CI.
- Next: merge and deploy with sending off. Seed drafts. Dry run in production (`EMAIL_PROVIDER=log` shows the welcome catch-up count). Real test sends to the allowlisted test address. Aharon approves the welcome copy first.
- Then: approve the welcome and remove the allowlist. Every enrollee so far gets one welcome, and new enrollees get theirs within 5 minutes.
- By 6.12: approve the opening-survey, daily and closing emails. Reminders need the Zoom link.
- 7.12: opening survey 12:00, reminder 20:30, session 21:00.

If Brevo or DNS is not ready in time, there is no automatic alternative. The interim option is a manual send by Aharon from his own mailbox, which is his decision.

## Open items needing Aharon

Brevo sign-up email; DNS access or adding the records; sender name and address; copy approval; Zoom link; survey questions; MASA50 paid test; approval to pause 280069/280071 at cutover; test recipient address.
