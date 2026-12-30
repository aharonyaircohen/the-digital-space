# Masa participant journey — tasks#135 (partial)

`MASA_JOURNEY_ENABLED=true` opts into these additions; absent/false preserves the
existing creation and OAuth behavior. Existing WAITLIST_CONVERSION_ENABLED and
Grow/Make creation/configuration gates remain mandatory. No environment is set
by this change. Outstanding correlated receipts retain settlement authority if
the new switch is later disabled; disabling creation cannot erase a payment.

## Manual opening

An enabled Admin may POST `/admin/api/waitlist-conversion/courses/:id/journey-open`
with the workspace CSRF token and strict JSON:

```json
{"commandId":"unique UUID","expectedRevision":0,"cohortId":123,"startsAt":"2027-02-01T08:00:00Z","endsAt":"2027-02-02T08:00:00Z","csrf":"workspace CSRF token"}
```

The course ID must be the actual Masa course. A pre-existing same-course cohort,
approved consent/screening, reconciled commerce and reviewed 360 ILS Grow/Make
price are required. The command never changes price. In one transaction it sets
course/cohort dates, announces dates, opens a 48-hour invitation window, creates
eligible invitations and records the returned consent link and replay evidence.
The current restored CMS price is 520 ILS and consent is missing: opening correctly
requires prerequisite review, rather than silently inventing commercial terms.
Date changes invalidate #126 readiness. No email or provider call occurs here.
There is no scheduled opening, public launch or automatic email batch approval.
This first slice supplies an Admin API action; a convenient Admin form is pending.

The consent link is shared but authority is personal: only the verified Google
email matching one current, active invitation may create a first account while
REGISTRATION_OPEN is false. No account is created from request email or redirect
query parameters. Normal identity collision/admin/disabled guards remain in place.
Account creation grants no enrollment. After consent, existing conversion checks
claim a checkout, then Make B runs outside the committed transaction. The exact
checkout UUID follows the verified callback into payment, enrollment, invitation,
waitlist state and retained status event in a single transaction. Make A runs only
after commit. Duplicate callbacks do not create another enrollment or conversion. Pre-network
preparation rejection rolls back the invitation claim, allowing corrected consent.
Authenticated learner IDs supply independent attempt budgets; opening takes the
offering lock before readiness, matching settlement and enrollment triggers.
The reviewed price is reread under the course row lock. First receipts after
invitation expiry/cancellation retain a payment review and conversion exception
without enrollment or Make A approval; manual reconciliation remains necessary.

## Remaining work (do not activate as a complete journey)

1. Admin form and actual invitation delivery/link presentation to the participant.
2. Opening/date email and payment confirmation through #126, Staging-only test
   recipient capture and authenticated Admin rendering. No delivery policy changed.
3. Authenticated stored-status return page and provider success URL integration.
4. Course/content publication in the opening command, with ordinary enrollment
   visibility. Prefer explicit publication of reviewed course and available lessons;
   never grant broad draft-preview rights or weaken learner visibility rules.

No new public Hebrew copy or TEST public/email content was introduced. Missing
approved copy: opening subject/body (firstName, courseTitle, startsAt/timeZone,
consent/paymentLink, priorityExpiresAt); payment confirmation subject/body
(firstName, courseTitle, startsAt, courseLink); return-page status messages
(pending/paid/review/failed) and course-link label. Reuse existing approved labels
where appropriate; unapproved TEST copy must be Staging-only in the next slice.

The provided Grow module spec explicitly exposes `mapper.successUrl`, an external
HTTPS after-payment URL. The future Make B mapping must receive a server-generated
same-origin status URL and assign it to Grow's successUrl. The redirect is never
payment evidence. No Make scenario was changed and no success URL is emitted yet.

## Proof

`tests/masa-journey-db.ts` runs only on its fixed disposable unix-socket restore
inside a network namespace with no external interfaces, sending disabled and
injected Make B/A mocks. It uses existing restored Masa course 8 and verifies
protected other CMS courses, user 4 and existing email templates unchanged.
`tests/masa-journey.test.mjs` covers default-off and verified-email/intent scoping.
No migration or hosted data mutation is part of this slice. Current hosted CMS,
restricted hosted runtime grants, participant/browser E2E and screenshots remain
release prerequisites. This is intentionally a WIP, not a release claim.
