# Spec: portal course emails for מסע בנשימה cycle 2 (Option B)

Status: building on `feat/course-emails`. Not merged and not deployed. Sending is off by default.

## Decisions

- **Provider: Brevo**, through the transactional API (`POST /v3/smtp/email`). The free plan allows 300 emails a day. Cycle 2 needs about 50 × 17 emails over 8 days, with a peak of about 150 a day (welcome backlog, then daily plus reminder). It needs no paid plan, and the earlier decision (1, 16) already chose Brevo. The free plan may add Brevo branding to emails. Removing it requires a paid plan, which needs Aharon's approval.
- **Sender domain: `gameofcreation.tech`**, the only domain of Aharon's that the team knows. Its DNS is hosted by Hostinger (NS `*.dns-parking.com`). It has no SPF and no DMARC record today. The records come from Brevo's domain-authentication screen: a `brevo-code` TXT, two DKIM CNAMEs (`brevo1._domainkey`, `brevo2._domainkey`) and `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:<address>`. If Smoove sends from a course-brand domain, prefer that domain (open question for Aharon). Suggested sender: `"מסע בנשימה" <masa@gameofcreation.tech>`, with a reply-to Aharon reads.
- **Scheduling happens in the portal**, not at the provider. The existing `tdspace-outbox` cron (`*/5 * * * *`) runs an email pass over `course-emails` templates and records each delivery in `email-sends`, unique per (template, learner). This gives at-most-once delivery, a per-recipient log, automatic catch-up for late enrollees, admin preview and pause, and no dependence on provider features.
- **Welcome on enrollment** works by reconciliation, not a hook. Every enrollment path writes SQL directly (Grow intake, scholarship coupon, CSV import, admin), so a Payload hook would miss most of them. The pass picks up any active enrollment that has no welcome row within 5 minutes.
- **Surveys: use the built-in pre/post survey** (`docs/course-surveys.md`). Emails deep-link to `/learn/<courseId>`, which shows the before survey on entry. The survey supports up to 20 questions, either 1–5 scales with end labels or free text, and needs at least one scale question. It can hold the Smoove form questions if they are of those types, but nobody has read the questions of forms 627083/628061 (no Smoove login). Gap: the after survey opens only on course completion. A date-based opening ("after survey opens at", about 2–3 hours of work) is needed before 14.12, or the closing email will lead people who have not completed the course to nothing. The closing-survey draft carries a `[[...]]` marker until this is decided.

## Flows (seeded as drafts by `emails/seed-masa-cycle2.ts`)

| key | When (Israel time) | Window | Copy source |
|---|---|---|---|
| welcome | on enrollment | until 14.12 23:00 | new draft |
| opening-survey | 7.12 12:00 | until 13.12 21:00 (catch-up) | new draft |
| day-1 … day-7 | 8.12–14.12 08:00 | 12h | Courses handoff (approved for Smoove) |
| reminder-1 … reminder-7 | 7.12–13.12 20:30 | until 21:00 | new draft, blocked on the Zoom link |
| closing-survey | 14.12 12:00 | until 21.12 12:00 | new draft, blocked on the survey decision |

## Timeline

- 30.11–1.12: Aharon creates the Brevo account and DNS records, and sends the Zoom link and the survey questions. Codex reviews and opens the PR, then CI. Build the date-based after survey.
- 2.12: merge and deploy with sending off. Seed drafts. Dry run in production. Real test sends to the allowlisted test address. Aharon reviews the copy in the admin preview.
- 3.12 (Thu), **go/no-go**: copy approved, domain verified, test emails delivered to inbox (not spam) in Gmail and on a phone, with RTL correct. If any of these fail, the fallback applies: Smoove automations 280069/280071 stay active for this cycle and portal payers move to Smoove list 1190898 by CSV. Only Aharon can pause the automations.
- 4.12–6.12: if go, approve the templates and send the welcome to existing enrollees. Aharon pauses 280069/280071 before any portal survey or daily email time, and no later than 7.12 at 11:00.
- 7.12: opening survey 12:00, reminder 20:30, session 21:00.

## Open items needing Aharon

Brevo sign-up email; DNS access or adding the records; sender name and address; copy approval; Zoom link; survey questions; MASA50 paid test; approval to pause 280069/280071 at cutover; test recipient address.
