# Chronic dehydration - full course

Issue #18 builds the explicitly approved course on develop and staging. The
existing Payload Course4 and Lesson10 are upgraded in place. Main, production,
Payload Admin colors and the email flow are outside this change.

## Authoritative content

The mapping is GitHub task comment7902160538. The 11 lesson files come from
`aharonyaircohen/the-waters` commit`c09410b83c91f0203469e6a965025507aed5c568`,
`courses/chronic-dehydration-1/lessons/`. Fixtures preserve the original bytes
except em/en dashes, which become ASCII hyphens, and the explicitly approved
December 2026 disclaimer replacement in `00-intro.md`. Hebrew maqaf stays unchanged.
The manifest pins each normalized file hash; runtime import rejects missing,
extra or edited source files. Lesson titles use the authoritative video table.

| Video | Source files | YouTube ID |
|---|---|---|
| 0 | 00 | LXJ6AgNIQP4 |
| 1 | 01 + 02 | 52UoYMGZsbA |
| 2 | 03 | cN4LXpX7xXY |
| 3 | 04 | f0HgEA8nhB8 |
| 4 | 05 | Gk-D1PZQaAg |
| 5 v2 | 06 | t1B5vVyOeZw |
| 6 | 07 | Elx6XhjDqFk |
| 7 | 08 | AWEpl6fwoU8 |
| 8 | 09 | PN8Bvf1WhKk |
| Written closing | 10 | none |

Unit0 (the first displayed lesson, video #0) contains the exact Aharon-approved
`הבהרה חשובה` and three paragraphs from `chronic-dehydration-disclaimer.mjs`;
the entire previous legal block is removed. No lesson source or generated body
may contain `PLACEHOLDER`. The shared
Lexical builder preserves headings, emphasis, links, ordered/nested lists and
quotes. Source prose is compared to the resulting body before import. Existing
sample formatting remains supported.

## Guarded staging import

The reserved course must have the expected slug, title and description. The
existing Lesson10 must match the exact approved sample or a completed planned
unit. Its ID and position remain; its title becomes the authoritative video1
title and its body combines files01+02. All targets are validated before writes,
including uniqueness, attachment/schedule absence and protected IDs. Unexpected
content aborts. For the intro only, two canonical document digests permit the
exact previous rich/plain intro to upgrade to the approved replacement; JSON key
order does not affect matching. Unknown content and old intro bodies on any other
unit are rejected before writes. `--verify` never accepts an outdated intro as
complete. Apply preserves existing publication states and does not publish.
The importer resumes exact partial work without deleting data.

```sh
node staging/chronic-dehydration-full-import.mjs --apply
node staging/chronic-dehydration-full-import.mjs --verify
node staging/chronic-dehydration-full-import.mjs --publish
```

Apply saves drafts. Publication publishes every lesson before the Course to
satisfy existing CMS readiness. Repeating apply, verify or publish is a no-op on
the completed corresponding state; verification cannot publish. Mutating CLI
modes take an exclusive staging lock and release only their own inode.
Hosting must attest the pinned Render service, develop branch, staging mode
and disabled mail. The REST transport pins the origin and binds each allowed
patch to that lesson's planned body/title/video. It cannot express a delete,
enrollment, progress, coupon, mail or unrelated record mutation.

## Learner rendering

Video lessons show approved text below the existing player. Written-only lessons
in video courses use the existing document lesson route; malformed nonempty
video URLs remain invalid. The closing unit is linked from the course page,
and query links redirect to its document route. Shared reading styles retain
existing RTL and light/dark tokens. Payload Admin styles are unchanged.

## Verification

```sh
npm run test:unit
npm run lint
npm run typecheck
npm run build
```

The real HTTP integration fixture requires a newly created, owned empty loopback
Payload database/server. It creates only disposable fixtures, upgrades the
sample, publishes all ten units, proves repeat no-ops and denies an unassigned
learner. Set `COURSE_PROOF_ACK=owned-empty-loopback-database`,
`COURSE_PROOF_BASE=http://127.0.0.1:PORT`, and an existing absolute
`COURSE_PROOF_OUTPUT` outside the repository, then run
`node tests/chronic-dehydration-db-proof.mjs`. It retains proof JSON and a private
synthetic learner token in that output directory. Never run it against staging.

Install the independently reviewed new runner
`ops/qa/chronic-dehydration-full-course.cjs` in `/srv/ops/qa`. Its two positional
arguments are the absolute repository and evidence paths. Staging requires
`COURSE_QA_SHA` matching the deployed build before credentials are sent. It uses
existing synthetic learner6, verifies all ten live bodies/videos, then exercises
all units, the mobile drawer, written closing links, RTL/overflow and guest
denial at390/1280 in light/dark. Screenshots use the existing identity masking
helper. External traffic and mutations are blocked except precisely scoped
view-on-mount progress for that synthetic learner and these Course4 lessons.
No enrollment is created or changed on staging.

For an owned loopback proof, set `COURSE_QA_BASE`, `COURSE_QA_PROOF` to the
integration JSON and `COURSE_QA_TOKEN_FILE` to its synthetic token. This mode
never reads staging credentials or calls Render. Live YouTube playback is not
claimed; the mapping is authoritative and playback activation is excluded.

## Desktop outline polish (tasks #18 / #14)

At 1280px and above, Course4 uses a sticky right-hand outline, offset by the
shared `--site-header-height` (77px including border) plus 16px. Its bounded
`100dvh` height, native vertical scrollport, contained overscroll and focus padding
keep every lesson reachable without moving the content column. The existing
shared sticky header consumes the same geometry role. At narrower widths the
existing responsive grid/drawer remains unchanged. Other courses retain their
existing outline behavior. No palette or access/progress logic changes.

`tests/chronic-dehydration-full-course.test.mjs` verifies exact approved copy,
all nine independently pinned Hebrew video IDs, zero placeholders, guarded
historical-body upgrades, key-order invariance, no-op repeat, read-only verify
and unknown-body rejection before writes. The existing IDs already match the
approved table, including video5 v2; no speculative replacement is made.

`ops/qa/lesson-ux.browser.test.cjs` and the installed
`/srv/ops/qa/kod-l4-lesson-ux.cjs` entry exercise actual React/MUI components with
inert providers. The 390/1280 light/dark RTL matrix includes a long lesson and
tall outline, a 1200px document scroll, header/sidebar viewport geometry,
independent outline wheel scrolling, keyboard reachability of the last lesson,
mobile drawer recovery, zero placeholders and external screenshots. Existing
320/768 checks remain. These fixture screenshots are not deployed staging proof.

No English Chronic Dehydration course pages, seed or English video map exist in
this repository. CMS inventory requires an authenticated staging password-gate
session and is separately recorded in the task REPORT; repository absence alone
does not establish CMS absence. No English course is created by this polish.

## Production insert-only deploy seed (tasks#43)

The production branch of `deployment/seed-site.ts` runs
`seedChronicDehydration` after the existing CMS seed. Staging never invokes this
new seed. It uses Payload's internal database connection and Local API, with no
Admin credentials, network imports, new schema, or dependencies. The pinned
manifest hashes and existing rich-text plan builder validate all ten units
before any database write. Course metadata comes from the approved `COURSE`
constant; only the explicitly approved publication state and hidden catalog
visibility differ. The exact test identity is read from the existing approved
`docs/testing/test-user.md` account entry and is never logged.

A single database transaction and transaction-scoped advisory lock serialize
repeat deploy seeds. The course is created published only when its slug is
absent; missing lessons are created published by course ID and position (the
lesson collection has no slug field). Existing courses and lessons are skipped
regardless of their content or lifecycle state. A private request-identity grant
allows only this exact hidden course to pass the published-course creation
check inside the transaction. Normal publication checks and lesson validation
remain active. Failure rolls back the new course, lessons and enrollment
together, so the new course cannot become visible with only some units saved.

Only the documented test account can receive an enrollment. A missing account
or existing active enrollment is a no-op. An existing revoked enrollment is
preserved and reported as `revoked-preserved`: the unique `(course,user)` index
prevents inserting a second row, and insert-only authorization does not permit
reactivation. No other user or enrollment is changed. The seed never queries
or writes `site-catalog-water`, so its public coming-soon card is retained.
Email and waitlist-conversion flags are untouched.

The additive-seed unit suite exercises exact content, first/repeat/partial
states, missing accounts, revocations, ordinary publication denial, scoped
grants, transaction commit/rollback and source tampering. It does not claim a
live production or staging proof. Before merge, an independent fresh review
must examine the publication grant and transaction boundary. Rollback before
release is to close the PR; a later code rollback disables future seed runs
without deleting or overwriting retained course data. Any change to deployed
content requires separate owner approval.

### Open-course QA runner (tasks#76)

`ops/qa/chronic-dehydration-open.cjs` is exposed through
`/srv/ops/qa/chronic-dehydration-open.cjs`. Call `runChronicDehydrationOpenCase`
with the existing browser, exact Staging origin, absolute `outDir`, deployed
`expectedSHA`, trusted `attest` callback, `courseID`, `lastLessonID`, and
`resourceLessonID` (resolve lesson position 7). Pass `stagingGateCookies` as a
Playwright cookie array obtained by the caller through the authorized Staging
access flow; never log cookie values. Cookies are installed before navigation.

The runner captures anonymous home/catalog/entry pages in all four viewport/theme
combinations before signing in once. The same context and synthetic identity then
capture the first lesson, lesson 7 resources, final lesson, referral viewport, and
water waitlist in all four combinations. It checks forged confirmation before
returning to the attributed waitlist URL for its single submission. The operator
attestation must confirm one learner, only the intended course enrollment, one
waitlist entry, and no email/job deltas. Same-origin GET image/media requests and
`_next/image` are allowed; external requests remain blocked. Screenshots blur
focus and mask email text and filled controls, retaining empty form fields.
Local screenshots and mock orchestration tests do not attest a deployed journey
or live Google authentication.

## tasks#76 production release preparation (2026-12-28)

The release branch starts at main `18cc020` and includes only the tasks#76
commits from PRs #410 and #411. It excludes survey parity (#407), tasks#84,
tasks#85, and other develop work. Opening this PR does not merge or deploy it.

The shared feature policy permits explicit staging and production. Production
requires both `SERVER_URL` and `NEXT_PUBLIC_SERVER_URL`, matching HTTPS origins
(for example `https://gameofcreation.tech`). Local, unknown, malformed, HTTP,
credential-bearing, path-bearing, or mismatched origins fail closed. Entry remains
noindex; its authenticated write is POST-only. Waitlist activation retains its
existing separate configuration requirements.

After the existing production course seed, `release-chronic-dehydration-76.ts`
uses the seed's advisory lock and a dedicated transaction. The additive migration
creates an append-only `course_release_backups` table. Before content writes,
the release snapshots the complete course and all ten lesson rows under
`tasks76-prod-2026-12-28`. Snapshot and release writes commit together. This key is
also the completion marker: reruns do no writes and preserve subsequent editorial
changes. No database rows, content, connection strings or exception details are
printed. The deployment wrapper reports application-owned failure labels only.

The exact text pairs come from the verified tasks76 content plan. The checked-in
regression fixture contains only affected paragraphs/headings and adjacent
preservation examples; the original lesson-7 body supplies the old study URL.
The 2016 year retains its bold formatting and the journal retains its italics.
The continuation paragraph is removed only from the persisted lesson body;
`staging/content/` remains unchanged. Lesson updates assign only body and
updated timestamp. Existing titles, videos, positions, state, publication dates,
and attachment relationships remain intact.

The release creates the dedicated hidden draft `mayim-marvim` document course,
approved waitlist configuration (`wordingVersion=tasks76-prod-2026-12-28`),
waitlist policy and matching interest projection when missing. Existing editorial
configuration remains authoritative. No other course is changed. Both
`EMAIL_SENDING_ENABLED=false` and `WAITLIST_CONVERSION_ENABLED=false` are mandatory
release preconditions; the release creates no enrollment, email or outbox event.

**Position prerequisite:** this release requires the brief's persisted positions
1..10. Production invokes the seed's explicit `release76` mode: an existing
course is read-only and must already have exactly 1..10; a new course receives
only new rows at 1..10, without a test enrollment. The legacy seed mode retains
its existing 5,10,20,...,100 contract for other callers. Existing legacy or partial
layouts fail before course/lesson writes; no persisted rows are renumbered.
Production's actual layout is unverified and must meet this precondition.

Focused verification: `node --test tests/chronic-dehydration-release.test.mjs`.
The PostgreSQL 16 proof is `payload run tests/chronic-dehydration-release-db.ts`,
with a fresh disposable local database `t76_release` on 127.0.0.1:55477,
`APP_ENV=local`, a test `PAYLOAD_SECRET`, and both sending/conversion flags false.
It bootstraps the local application schema and backup SQL, then tests backup
ordering at the database trigger boundary, rollback after a forced late failure,
exact title/body/link/configuration results, every protected lesson field,
concurrent and repeated idempotency, append-only enforcement, later editorial
preservation and zero email/job/enrollment writes. It refuses other database URLs.

CI runs both PostgreSQL proofs in a newly created loopback-only PostgreSQL 16
container. `tests/chronic-dehydration-release-fresh-db.ts` exercises the real
production seed mode followed by the release, repeats that exact sequence, checks
protected fields and backup content, and proves that a legacy layout is rejected
without extra inserts. The main database proof also calls the production seed
before initial release and replay. No production service is accessed by these tests.
