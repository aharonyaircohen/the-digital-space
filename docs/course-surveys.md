# Course surveys

In a course’s admin record, enable the survey and edit its ordered question list. The template has one required 1–5 question. Additional scale questions and optional text prompts are available. The same questions appear before and after the course. Once the first answer is saved, the question set is frozen and the dashboard shows the lock.

Learners see the before survey on entry, including when entering via a lesson link. The before requirement defaults to on. Turning it off allows one permanent skip. A skip opens the lessons and is counted as a non-response. The after survey becomes available on first course completion and stays available on the course page until submitted, including if completion is undone or lessons are added later.

The report uses current enrolled learners and retains historical respondents who have since been unenrolled. Both response rates use that population as the denominator. For each scale question the paired change is the mean after score minus the mean before score among learners who answered both stages. The all-respondent change can compare different groups. The CSV contains one row per learner in the report population, with a delta only for paired scale answers.

Run the Payload migration before deploying. Submissions and outbox writes commit together. The keys are `survey_before_submitted:{userId}:{courseId}` and `survey_after_submitted:{userId}:{courseId}`. The outbox carries identifiers and never includes answer text or scores. A skip does not enqueue an event.

Run the migrated PostgreSQL proof through `tests/google-db-proof.mjs` on a disposable database, as in PR checks. For the optional browser flow, set `PROOF_BASE_URL`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` for a disposable local instance with learner password login enabled. Run `python3 tests/surveys-browser.py` with Python Playwright and Chromium installed. Set `CHROMIUM_BIN` if its executable differs from `/usr/bin/chromium`.
