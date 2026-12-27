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

The default matrix captures eight real pages (Surveys and Assignments lists,
published revision, Course/Lesson assignment fields, standalone, lesson and
course runtime) at both widths/themes: 32 cells with a viewport PNG at the exact requested width, centered on the
Phase3 feature, plus an uncropped full-document PNG for each cell. Geometry
is asserted before capture; native offscreen measurement nodes may widen the
supplementary full-document image but never conceal new overflow. Keyboard Space must update
CourseSurvey's React/MUI state. Runtime/React hydration and HTTP 5xx failures
fail the run, including failures from the unchanged native control pages.

The original intercepted failure had three harness causes: Payload relationship
queries use POST with an explicit GET override; JSON fields load pinned Monaco
assets from a CDN; native join fields render through a Next table-state action.
The blanket write/external guard aborted these required reads, leaving failed
fetches and an uninitialized editor. The fixed guard converts relationship
queries to real loopback GETs and serves exact Monaco bytes from the pinned
`cms-qa-monaco` dev alias. The app's existing Monaco peer remains unchanged.
No external network access, editor stub, design/CSS change or suppressed runtime
error is used.

Only the exact table-state body for the fixture's Course/Lesson join, with the
server-function ID from that build, may use POST. Before capture, both native
preference records must already equal `{limit:10}`; identities must be active
`testUser` fixtures at example.test. Their IDs, values and updatedAt must remain
unchanged afterward. Every content write, fork/publish action, other server
function, redirect and external request remains blocked. Preseeding happens
only in the disposable fixture, never in the capture runner.

Geometry excludes zero-area/invisible native boxes. Native lists are compared
to the unchanged Courses list; Course/Lesson forms are compared to identically
seeded unassigned form controls. This accounts for existing Payload metadata,
empty selection bars and Lexical's offscreen measurement node in RTL. Document
width and exact visible native tag/class/geometry must match the control; added
placement/form overflow still fails. Native table contents remain scrollable.

For reproducible acceptance, install this checkout's own `npm ci` dependencies
(do not symlink another checkout's node_modules), use a completed isolated
production build and keep dev/build output directories separate. A shared old
webpack dev graph was also observed hanging on /learn while native navigation
failed; fresh isolated dependencies/dev output and the production build both
rendered correctly. That environment failure is separate from the intercepted
Admin failures above.

1. Provision an empty owned loopback PostgreSQL DB named
   `cms_phase3_visual_fixture`; set APP_ENV=local, EMAIL_SENDING_ENABLED=false,
   a disposable PAYLOAD_SECRET, private media/TMPDIR and its DATABASE_URL.
2. Build with NODE_ENV=production, PAYLOAD_LOCAL_BENCHMARK=1 and an isolated
   PAYLOAD_PROOF_DIST (for example `.next-proof/phase3-browser`).
3. Set CMS_PHASE3_QA_ORIGIN to the owned HTTP loopback origin,
   CMS_PHASE3_QA_DIST to that build directory and CMS_PHASE3_QA_MANIFEST to a
   private output file. With NODE_ENV=development run
   `payload run tests/cms-survey-phase3-browser-fixture.ts`.
4. Start that completed build on the configured loopback origin, using the same
   dist, local benchmark and disposable DB settings. Run
   `node ops/qa/cms-phase3-browser.cjs` with CMS_PHASE3_QA_MANIFEST,
   CMS_PHASE3_QA_OUT, NODE_PATH pointing to installed Playwright and its browser
   path. Keep the private manifest out of Git and reports.
5. Retain results.json and both PNGs per cell; compare fixture table snapshots before
   and after to prove captures did not mutate the owned DB. The capture has a
   ten-minute ceiling and bounded readiness/navigation waits.

`cms-phase3-capture.browser.test.cjs` runs in the existing browser CI job. It
covers streamed scripts, actual local Monaco initialization, read-query
normalization, strict action matching, forbidden traffic, runtime failures and
negative overflow controls. It does not replace the real-app matrix.
