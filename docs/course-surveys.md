# Course surveys

In a course's admin record, each stage has its own status toggle: **סקר פתיחה: פעיל / טיוטה** (`surveyEnabled`) and **סקר סיום: פעיל / טיוטה** (`surveyClosingEnabled`). Both default to draft. Edit the question lists in the same record. The template has one required 1–5 question. Additional scale questions and optional text prompts are available. Once the first real (non-test) answer is saved, the question set and envelope are frozen and the dashboard shows the lock. The database trigger is installed by the migration and recorded under `customTriggers` in its snapshot because Payload does not generate trigger definitions. Test-user responses do not lock the question set and are excluded from the report.

When the opening survey is active, enrolled learners see it immediately on their next lesson visit, even if they have already started, including when entering via a lesson link. The before requirement defaults to on. Turning it off allows one permanent skip. A skip opens the lessons and is counted as a non-response. When the opening survey is draft, it is shown to nobody and does not gate lessons.

When the closing survey is active, enrolled learners see it immediately on the course page and `/survey`, after the opening survey is resolved if the opening survey is also active. When the closing survey is draft, nobody sees it. Lesson completion does not open the closing survey, and there is no date-based opening. The two toggles are independent: closing can be active while opening is draft. If both are active and the opening is not yet resolved, the opening form is shown first and closing submissions are rejected until opening is resolved.

The report uses current enrolled learners and retains historical respondents who have since been unenrolled. Both response rates use that population as the denominator. For each scale question the paired change is the mean after score minus the mean before score among learners who answered both stages. The all-respondent change can compare different groups. The CSV contains one row per learner in the report population, with a delta only for paired scale answers.

Run the Payload migration before deploying. Submissions and outbox writes commit together. The keys are `survey_before_submitted:{userId}:{courseId}` and `survey_after_submitted:{userId}:{courseId}`. The outbox carries identifiers and never includes answer text or scores. A skip does not enqueue an event. Rolling back the survey migration deletes survey responses and all `survey_before_submitted` and `survey_after_submitted` rows from `domain_events`, including processed rows and their idempotency keys.

Run the migrated PostgreSQL proof through `tests/google-db-proof.mjs` on a disposable database, as in PR checks. For the optional browser flow, set `PROOF_BASE_URL`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` for a disposable local instance with learner password login enabled. Run `python3 tests/surveys-browser.py` with Python Playwright and Chromium installed. Set `CHROMIUM_BIN` if its executable differs from `/usr/bin/chromium`.

The opening and closing question lists can differ. `surveyQuestions` is the opening set. `surveyQuestionsAfter`, when present, is the closing set; otherwise the opening set is reused. Scale questions with the same score range are compared before and after if they share a label or an explicit pair key. Ratings with different ranges are reported separately. A scale may use any integer range from 0–10 inclusive (the default remains 1–5, so existing answers stay valid). Each question has its own required flag: scales default to required, text and choice questions default to optional, matching previous behaviour. A `choice` question is a single-select list with fixed options.

After a learner submits the closing survey, the learner course page shows a personal comparison of their own opening and closing ratings for the paired scale questions. The comparison is server-checked: it is loaded only for the signed-in enrolled learner from that learner's own `survey_responses` rows, never from a client-supplied user id, and it is not exposed to other learners or in admin/public routes. It is not shown until the closing survey has been submitted; if the opening response is missing, the UI shows the closing numbers with a neutral missing-opening note instead of inventing values.

Each stage can have its own title, intro, thank-you text and submit-button label. Empty values keep the original headings ("סקר לפני תחילת הקורס" / "סקר לאחר סיום הקורס") and the "שליחת הסקר" button. The before survey still appears immediately on course entry, including when a learner opens a lesson link.

The learner form uses the MUI theme: 0–10 rating scales are wrapped pill radios with 44px targets, choice questions use themed selects and text answers use themed multiline fields. Validation messages are Hebrew, optional markers stay in helper text, longer forms show a progress line, and the submit bar sticks to the bottom on mobile.

To load the מסע בנשימה cycle-2 copy (from smoove forms 627083 and 628061, with the course name "מסע בנשימה" in titles, intro and thank-you only), run `npx payload run surveys/seed-masa-cycle2.ts` on a non-production database. The seed never enables the survey and never overwrites a locked question set. Do not run it against production without approval.


The explicit admin `POST /admin/api/survey-staging-close-rollback` operation closes
mirrored rollback only on the identified Staging deployment and database. It
requires a current active admin, the exact configured server origin, open survey
writes, independent mode with epoch at least one, and clean parity. The fenced
transaction records one audit entry with the actor and parity proof; retries do
not add entries. Nothing invokes this operation automatically. Once closed,
legacy assignments can reference a new published revision while existing response
snapshots remain immutable. The course report projects each response from its own
snapshot onto the current questions by key, questionId, then compatible kind and
label; newly inserted questions have null historical answers.
