# Masa participant journey — tasks#135

Default-off `MASA_JOURNEY_ENABLED` adds manual date/opening, invited account
creation, correlated Grow/Make settlement and stored-status welcome. Existing
conversion and Grow/Make gates remain mandatory. No environment is changed here.
Outstanding verified receipts still settle with the creation flag off.

## Staging operator journey

1. After an approved deployment, keep `EMAIL_SENDING_ENABLED=false`, set
   `APP_ENV=staging`, `MASA_JOURNEY_ENABLED=true`, `WAITLIST_CONVERSION_ENABLED=true`,
   `EMAIL_TRANSPORT=capture`, `EMAIL_PROVIDER=log`, an absolute writable
   `EMAIL_CAPTURE_DIR`, and no Brevo key. Use sandbox Grow/Make settings, simulator
   off, and `REGISTRATION_OPEN=false`. Keep the existing restricted conversion
   runtime role; owner credentials are refused. Configure consent wording versions,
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
   `/courses/masa-banishima/welcome`. Map it to Grow's `mapper.successUrl` in the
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
   sends; retain the directory across restarts if evidence must persist.

## Scope and copy

Both new messages are Staging-only, reserved `example.com` TEST placeholders.
There is no production Masa email launch in this change, and no existing worker
policy or #126 enrollment cutoff is weakened. Final approved opening subject/body
(firstName, courseTitle, date/timeZone, consentLink, invitation expiry), confirmation
subject/body (firstName, courseTitle, date/timeZone, courseLink), and pending/review/
failed return copy are still missing. Pending copy outside Staging is neutral.

The date correction replaces only the existing landing date slot with the course
schedule in its time zone. Consent inputs/checkbox layout and duplicate course
back-link removal reuse existing design tokens and approved labels.

## Verification

`tests/masa-journey-db.ts` uses a network-isolated disposable newest Staging dump,
mock Make and capture only. It proves pre-registration before readiness, revoke,
once-only capture, Admin-only synthetic signup/single-use ticket/no enrollment,
settlement and stored status. `ops/qa/masa-journey.cjs` exercises the real Admin
components with synthetic API responses at 390/1280 light/dark. The actual optimized
app browser proof additionally covers pending/paid, published course access,
February landing date and invited consent styling. Hosted end-to-end payment,
Make scenario mapping and hosted runtime ACLs remain release prerequisites.
