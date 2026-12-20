# Phase 3 real-user acceptance (disposable fixtures only)

Do not run a live cutover to enable these checks. Use disposable runtime fixtures
from tests/cms-survey-phase3-runtime.ts; EMAIL_SENDING_ENABLED=false. All new
identities must use example.test/invalid. No production or protected staging IDs.
The coordinator owns installation to /srv/ops/qa and browser execution.

1. Sign in as an active admin. Open Surveys/revisions/assignments list/detail.
2. Create a Survey and valid draft question JSON; save, reopen, publish.
3. Verify current revision advances; published edits fail without mutation.
4. Fork, edit, publish; verify stable question IDs and original evidence retained.
5. In Course and Lesson Admin use Survey assignments relationship picker/drawer;
   choose a published revision of that survey; a wrong-course lesson must fail.
6. Attempt to edit a mirrored legacy placement; confirm the rollback guard fails.
7. As an enrolled learner, view the lesson placement in text and selected video.
8. As an authenticated learner, open /surveys/phase3-fixture after disposable
   cutover; submit and refresh; see only that learner's original answers.
9. Keep an old optional form open, rebind in Admin, then skip: 409; no response.
10. Submit concurrently/retry after rebind; one response, original revision intact.
11. Remove enrollment, disable user, archive survey, or schedule a future lesson;
    direct form/submission endpoints must deny access after each change.
12. Other learners, anonymous and disabled admins cannot use report/detail/CSV.
13. Filter reports by survey/revision/assignment/course/lesson/stage/date/preview;
    compare legacy counts/gating to the pre-change baseline.
14. Export formula/control-prefixed fixture answers; inspect quoted neutralized
    CSV, page boundaries and start/completion/count audit rows.
15. Roll back disposable selector: generic routes close and legacy flow persists.
16. Capture admin and learner at 390px and 1280px, light/dark, RTL. Check keyboard
    focus, question labels, no duplicate IDs for multiple placements, no horizontal
    overflow, and unchanged Payload palette. Retain screenshots and verdicts.

The capture runner compares native Payload Admin table overflow against the
existing Courses-list control in the same viewport/theme. It records inherited
RTL table overflow explicitly and rejects overflow outside native tables or a
wider document than that baseline. This preserves existing Admin styling.
