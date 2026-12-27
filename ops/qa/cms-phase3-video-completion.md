# Video lesson placement completion regression

Use an empty, owned loopback fixture DB, APP_ENV=local and
EMAIL_SENDING_ENABLED=false. Never use live/protected staging courses, users,
responses or enrollments. This is separate from the read-only capture matrix:
these steps intentionally submit only disposable fixture responses.

1. Seed a published video course, three published video lessons and an enrolled
   active test learner at example.test. Attach independent published survey
   revisions to the lessons: required with thank-you, optional with thank-you,
   and required with an empty thank-you. Use existing approved question bytes.
2. Open the first selected video lesson in the real learner route. Record the
   placement-list GET count after hydration (development Strict Mode may perform
   two initial GETs), and mark the current document with a JS sentinel.
3. Answer and submit. Confirm one placement-submit POST succeeds, the thank-you
   remains visible, and there is no completion list GET before Continue.
4. Click Continue. Without reloading or selecting another lesson, confirm an
   additional placement-list GET, disappearance of the thank-you/form and the
   original saved answer summary. The document sentinel must survive.
5. On the optional lesson, skip without answering. Confirm one POST with
   skip=true, an additional list GET and the saved skipped summary replacing
   the form, without a hard reload or lesson switch.
6. On the lesson without thank-you, submit normally. Confirm one POST and an
   additional list GET; the saved answers must replace the form immediately.
7. Repeat at 390px and 1280px in light/dark RTL with fresh test learners. Retain
   form and saved-state screenshots plus request counts and runtime errors.
   Block all external requests; YouTube playback is outside this survey proof.
8. Check failed/409 submissions remain retryable without triggering completion,
   and delayed list responses cannot overwrite a newly selected lesson/course.
   The committed real React/MUI lifecycle tests automate these cases; they run
   in test:unit and require no server, DB or browser network access.

Automation: `node --test tests/lesson-placement-surveys-lifecycle.test.mjs`.
The fixture rerenders the same client component/root, and the router double
records refresh without remounting it. Controlled transport supplies saved
responses only after the explicit completion refetch. This is component lifecycle
coverage, separate from the real-application browser acceptance above.
