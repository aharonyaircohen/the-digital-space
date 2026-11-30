# Permanent team test user

One permanent QA account for all portal testing and product rounds.

## Account

- **Email:** `sf8txr7t@mail.grokbot.com` (approved by Aharon for tests).
- **Name in the portal:** משתמש בדיקה (צוות)
- **Enrolled in:** the course `masa-banishima`.
- **Flag:** `users.testUser` (column `test_user`, migration `20261130_173000_user_test_flag`). Only admins can change it, like every user update.

## What is excluded

A test user is excluded from all participant statistics and survey data:

- The admin survey report, its CSV and the survey response counts (`readSurveyReport`, `surveyReportCountsCte`)
- The course overview funnel: active enrollments, signed in, unsubscribed, survey counts and Grow/coupon payments
- The course progress report and its CSV (course scope; the per-learner view of the test user still works)
- Brevo contact sync (the outbox worker skips test users as `skipped_ineligible`)
- Survey question-set locking: test-user answers never lock the questions, in the app and in the database trigger

**Not excluded (intended for QA):** course emails may still be sent to the test user when sending is turned on, and the admin students list still shows the account.

## Sign-in

- Password login page (production): https://gameofcreation.tech/login/test — normal learners stay Google-only; in production test users can only sign in with a password via /login/test (/auth/test-login), while admins keep the existing admin login.
- The password lives on the team box in `/home/box/secrets/portal-test-user.txt` (`chmod 600`). **Never paste the password in chat, PRs, issues or logs.**
- /login/test posts to /auth/test-login, which accepts only enabled learners flagged testUser and refuses admins and regular learners without creating a session. Admins sign in at /admin/login as before.

## Survey preview

On the course page, a test user sees a "כלי בדיקה" box with two links:

- `/learn/{courseId}/survey?preview=before` — opening survey preview
- `/learn/{courseId}/survey?preview=after` — closing survey preview

Preview renders the course's current configured questions and envelope even while the survey is disabled or not yet open. Submitting runs the normal client validation and then shows the thank-you state — **nothing is saved or counted**, no network request is made, and skip is not offered. For non-test learners `?preview=` is ignored.

## Rule

Every future test and every product round uses this user — not real participants and not new ad-hoc accounts. Synthetic data only. Do not enable surveys or email sending for testing.

Owner's rule (applies to every bot on the team, pass it on with any delegated task): before you or another team bot sends an email or message to anyone outside the team, buys, publishes or deletes something — stop and ask the owner for approval.
