# Video course manager acceptance (local synthetic data only)

Run against an existing approved loopback Payload/Next test server backed by a
new disposable PostgreSQL database. Do not use a shared preview or customer
account. No real YouTube request is made: browser networking is blocked except
for the supplied loopback app, and YouTube embed HTML is intercepted.

```bash
PROOF_BROWSER=/path/to/approved/local/chromium \
  python3 tests/qa_video_admin_browser.py http://127.0.0.1:PORT \
  --confirm-disposable-test-db --screenshots /private/path/to/proof
```

Checks: dummy accounts pre-seeded, then an actual manager signs in, creates a
two draft video courses, adds three lessons in the first course and two in
the second using synthetic YouTube-shaped identifiers, moves the last lesson
of course one to its first position, publishes both and grants one different
learner access to each via Enrollments. The suite requires different course
URLs and unchanged lesson order in course two. The enrolled learner signs in using the same login page
as a user and sees the revised Hebrew right-to-left playlist at 360 CSS pixels,
switches the three mock players without a route change, and does not cause a
player request before deliberate activation. The guest and both separately
signed-in learners are checked in isolated browser contexts, including direct
URL denial when a learner is only enrolled in the other course.

Manager usability observations to capture separately: language consistency
in course type, state, ordering and access controls; whether the manager can
find authoring/enrollment from dashboard without a bookmark; discoverability of
the smaller-number-first ordering rule; whether video-only authoring shows
irrelevant document controls. Direct dashboard route selection in the
automated script makes it an authoring correctness test, not an unaided
usability study.
