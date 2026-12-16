# Chronic dehydration course 1 sample (staging only)

This explicitly invoked importer creates a hidden draft document course and exactly
one draft lesson using the existing Payload courses/lessons schema and admin UI.
It does not run at startup. There are no UI, renderer, schema or email changes.
The legal placeholder is the existing course description, before its lessons.

The approved source copy is in the-waters `courses/chronic-dehydration-1/`
(source-only PR #48, merged to develop). Its SHA256 is pinned in the planner.
The portal fixture is the same unchanged full source for automatic comparison;
only the contiguous section starting `## שיעור 1: מהי התייבשות כרונית` and ending
immediately before the unit 2 wrapper is imported. The introduction and editorial
unit wrappers are not lesson content. Units 2–8 remain unbuilt pending approval.

The literal Markdown is preserved in ordinary Lexical text/linebreak nodes,
including punctuation, escaping, blank lines and trailing spaces. Markdown syntax
therefore remains visible in the existing RichText display. This deliberately
avoids text normalization; extraction compares the original UTF-8 slice exactly.

Run from the repository on the operations host:

```sh
node --test tests/chronic-dehydration.test.mjs
node staging/chronic-dehydration-import.mjs --apply
node staging/chronic-dehydration-import.mjs --verify
node /srv/ops/qa/chronic-dehydration.cjs /absolute/repository /absolute/evidence-directory
```

The importer reads the existing operations secret files without logging values.
It verifies the pinned Render staging service, develop branch, APP_ENV=staging and
EMAIL_SENDING_ENABLED=false through read-only Render requests filtered with jq.
It requires the existing test admin and excludes user 4. An exclusive owned
`/srv/codex/staging.lock` protects apply; a pre-existing lock aborts without removal.

Only POST courses/lessons with the exact planned draft bodies is allowed after
test admin login. No updates, deletes, registrations, enrollment or progress writes
are implemented. Existing exact content is a read-only no-op; an exact empty
course can resume its one missing lesson. Any collision, extra lesson or mismatch
fails before writing. A failed create leaves hidden draft records for inspection;
there is no rollback deletion. Requests reject redirects and have bounded timeouts.

QA verifies exact live content and guest exclusions, opens the existing admin
course/lesson forms at 390 and 1280 pixels, and saves four viewport screenshots.
Capture refuses visible email addresses. CDP captures the actual browser surface
to avoid Playwright's blank clipping on overflowing RTL admin documents.
PNG dimensions and nonblank pixels are asserted using the existing QA PNG inspector.
It uses the installed browsers at `/srv/ops/qa/browsers` by default.
All browser mutation requests are blocked. No learner enrollment is created to
obtain screenshots. Compare hashes of protected courses 1/2/3 and their lessons,
user 4 and all enrollments before and after the operation as an additional gate.

## Lesson formatting repair

The approved Markdown source stays immutable. `chronic-dehydration-rich-text.mjs`
converts its supported syntax to existing Lexical nodes; normalized plain text is
checked against the source, including the repeated lesson heading. The original
import creates formatted content and accepts an exact legacy body when verifying
the previous sample. No global renderer changes are needed.

`node staging/chronic-dehydration-format.mjs --verify` reads only; `--apply` uses
the staging lock and permits only a body PATCH of lesson10 in hidden course4,
after exact course, source and single-lesson checks. A formatted rerun is a no-op.
Hosting must remain the pinned staging/develop service with mail disabled.
Run `node --test tests/chronic-dehydration*.test.mjs` for regression coverage.

Install reviewed `ops/qa/chronic-dehydration-learner.cjs` in `/srv/ops/qa`.
Run with absolute `KOD_CD1_REPO` and `KOD_CD1_OUTPUT` paths. It authenticates existing
QA learner6, checks source equality and semantic markup at1280/390, permits only
view/complete progress requests for course4/lesson10, checks completion after
reload, and captures both screenshots. It leaves the QA lesson completed, blocks
other writes and does not enroll or send mail. Earlier enrollment-only captures
blocked progress requests and therefore showed a saving error; this scoped runner
tests real persistence.
