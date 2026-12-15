# the-digital-space

# המרחב הדיגיטלי · תצוגת מערכת קורסים

פיילוט פרטי המבוסס על Payload, Next.js/React ו-PostgreSQL. התצוגה כוללת פרק סינתטי עם שלושה שיעורים, כניסת לומד בהזמנה והורדת PDF בכפוף להרשמה לקורס. אין כאן תוכן קורס אמיתי, פרטי משתמשים, סליקה או חיבור ל-Smoove.

- [הנחיות תצוגת Render ובדיקות קבלה](staging/RENDER.md)
- התקנה מקומית: `npm ci` (Node 24.22.3). בדיקת טיפוסים: `npm run typecheck`.
- הרצה מקומית דורשת PostgreSQL מקומי ו-`DATABASE_URL` ו-`PAYLOAD_SECRET` ייחודיים לסביבת הבדיקה. אין לשמור סודות במאגר.
- פריסה מוצלחת ובדיקת שימוש בדפדפן הן שערים נפרדים מהעלאת הקוד. אין להשתמש בפיילוט עם נתוני ייצור.

## Content visibility

`content/visibility.ts` is the single canonical rule for publication visibility (PR1 baseline).

- **Responsibility boundary:** this module decides publication visibility only (state/release time). Enrollment/course access gates, attachment/media ownership, and role/admin checks remain enforced by their existing call sites.
- **Viewers:** every decision takes an explicit `Viewer`. PR1 behavior is baseline for all viewers (`systemViewer` for system/background jobs, `learnerViewer(db, userId)` for learner flows). `learnerViewer` is async and performs no DB query in PR1; the read dependency is accepted now so PR2 can resolve an active-enrollment capability from DB without changing call sites. `userId` must come from trusted authenticated server identity (e.g. `req.user`, which may be backed by a validated JWT). Capability/entitlement must never be trusted from a JWT claim or client-supplied flag; PR2 resolves it from DB and restricts it to active enrollments.
- **Final module API:** descriptors `courseContent` / `lessonContent` (`ContentDescriptor`); `contentIsVisible(descriptor, row, at, viewer)` (pure predicate); `visibilityWhere(descriptor, now, viewer)` (Payload Where); `visibilitySql(descriptor, { alias, clock?, form?, parameters }, viewer)` (raw SQL fragment); `databaseNow(db)` (query-time DB clock); `systemViewer` / `learnerViewer(db, userId)`.
- **Adding a content kind:** define a `ContentDescriptor` (no switches). State-only content provides state field/column; scheduleable content also provides publishAt field/SQL column and the owning-course id field/column (course = self id, lesson = parent course).
- **Three forms, one rule:** SQL forms are `published_state` (state-only membership), `released` (published + release time passed / no schedule), and `scheduled` (published with a future schedule). For state-only descriptors `released == published_state` and `scheduled` is `FALSE`. The same rule is expressed by `contentIsVisible` and `visibilityWhere`.
- **SQL bind-values contract:** `visibilitySql` takes the caller's shared `parameters` array for the same query. PR1 emits only static literals and does not append/mutate it; the contract allows a future central resolver to add a bound value and reference its `$N` slot without changing call sites. Identifiers/clock remain validated; no untrusted SQL is interpolated.
- **Time variants (precise):** pass a `Date` (`now`) to predicate/Where. SQL clock is constrained to `now()`, `clock_timestamp()`, or a validated CTE reference (`{ cte: 'clock', column: 't' }`); no arbitrary SQL. `now()` is transaction-stable (same value for the whole transaction) — use it for snapshot consistency inside a transaction. `clock_timestamp()` is wall-clock time at call time (advances within a transaction) — use it only where the query must observe time passing (e.g. worker claim/release check at execution moment). `{cte:'clock', column:'t'}` captures one query-time value in a CTE (typically `SELECT now() AS t`) so multiple joins in the same statement share one clock. `databaseNow(pool)` preserves query-time DB clock reads.
- **Baseline preserved:** integrations/progress/admin report do not add a new independent parent-course publication filter beyond their existing baseline behavior. The admin progress report (`progress/endpoints.ts`) filters lesson rows by release visibility but does not independently filter parent course publication; integrations worker and learner progress/snapshot paths apply course+lesson visibility through the central module where they already did.
- **Regression guard:** `node --test tests/content-visibility-guard.test.mjs` scans repository source (excluding `node_modules/.git/.next/.next-proof/media`, symlinks outside the repo, and non-runtime `tests/`/`migrations/`/`payload-types.ts`) for ad-hoc publication checks (SQL `state = 'published'` including alias/spacing variants, JS equality/inequality comparisons to `'published'`, and Payload `equals: 'published'` filters with unquoted or quoted operator keys). Any new match fails unless it is the owner module or a precise documented independent exception below. Adding a new learner visibility check to a file that already has an exception still fails (context-bound allowlist, no whole-file exemptions). Each precise allowlist entry permits one occurrence; copied exceptions, including copies on the same line, fail. Stale entries also fail.
- **Independent exceptions (not central visibility; preserved, with reason):**
  - `content/visibility.ts` — owner module only: canonical pure predicate, Payload Where builder, and SQL builder are the single publication-visibility decision source.
  - `collections/course-readiness.ts` (`needsPublicationCheck`) — write validation: publish-transition/readiness guard decides whether a course publish needs published-lesson readiness; not a learner visibility/read filter.
  - `collections/index.ts` Courses `beforeChange` readiness query (`where state equals published` for course lessons) — write validation: checks published-lesson existence before allowing course publication; intentionally state-based data-integrity, not release-schedule visibility.
  - `app/(payload)/admin/_components/lesson-publish-at.tsx` — admin UI display only: shows publish-at badge for published lessons; no access/visibility decision.
  - `emails/dry-run.ts` (`lessonInfo.state !== 'published'` heldReason) — diagnostic-only after the central visibility decision returned false (real delivery gate uses central visibility in `emails/worker.ts`); not a second visibility path.
  - `scripts/reschedule-cycle2/planner.mjs` (two checks) — operator/writer precondition checks: rejects mapping to an unpublished lesson and rejects an existing linked lesson that is not published same-course; not runtime learner visibility.
  - `staging/bootstrap-synthetic-courses.ts` — fixture/bootstrap writer: sets published state when creating/updating synthetic courses/lessons; no publication comparison/filter (not a visibility decision, not flagged by guard).
  - `staging/pilot-fixture.ts` — fixture/bootstrap writer: idempotent publish-state write guard for synthetic course setup; not learner visibility.
  - `staging/video-fixtures.ts` — fixture/bootstrap writer: SQL guard ensures only a pristine published demo-video fixture is replaced; not learner visibility.
  - Schema/types/migrations/docs describe/store state; not runtime visibility decisions.
- **Staging evidence:** staging screenshots only after approved merge; no deployment in this task.
- **No new permission in PR1:** viewer plumbing is prepared, but no capability/permission behavior changes.

### Preview drafts permission
An admin can enable **תצוגה מקדימה של טיוטות** (`canPreviewDrafts`) on a user in the users admin screen. It defaults to false and only admins can read or change the field; it is not saved in JWTs. The server resolves it from the database on each learner operation.

The permission reveals only draft courses with an active enrollment (`revoked_at IS NULL`) and their draft lessons. It neither enrolls users nor publishes a course, and does not reveal draft lessons of published courses. Published lessons with future release dates remain scheduled; draft lessons are previewable regardless of their publishAt until published. Revocation or disabling the account removes access. Public pages, anonymous APIs and background jobs never receive this capability.

Preview position, duration and completion writes are supported, but draft course completion emits no domain events. Admin progress reports/exports exclude draft courses and integration deliveries skip draft course events. This keeps preview bookkeeping out of baseline system metrics/deliveries. The central visibility module owns the preview decision in predicate, Payload Where and SQL forms; SQL appends course IDs to the caller's shared bind array. New callers must use `learnerViewer` only for authenticated learner contexts and `systemViewer` for public/system contexts.

Public shells that render authenticated navigation must pass `systemViewer` through `PortalFrame.visibilityViewer` (public previews do this automatically). The public global 404 does so explicitly, keeping preview course titles out of public HTML and navigation.

Preview survey responses retain server-only provenance: they resolve the preview learner’s survey gate but never emit events, enter reports/CSV or funnel answer counts, or freeze admin survey configuration, including after course publication. Existing non-preview responses retain their behavior.

Public portal navigation lives in `app/(learner)/_components/site-nav.tsx` and is
shared by the home, water, systems and manual system pages through `PortalFrame`.
The manual content is a verbatim snapshot of the-waters main branch README,
stored in `content/manual-ro-vortex.json`; its small renderer preserves the
source's headings, lists, paragraphs and links. Existing landing routes are unchanged.

Read-only browser regression: run `ops/qa/portal-navigation.cjs --baseline` before
deployment and without `--baseline` afterward, with `PORTAL_BASE_URL`,
`PORTAL_BASELINE`, `PORTAL_SHOTS`, `PORTAL_RESULT`, `AXE_PATH`, and
`PLAYWRIGHT_CORE` set. It checks existing public route content, menu clicks,
verbatim source text/links, RTL, overflow, both themes, and axe at 375/390/1280px.
