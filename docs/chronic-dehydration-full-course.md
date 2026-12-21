# Chronic dehydration - full course

Issue #18 builds the explicitly approved course on develop and staging. The
existing Payload Course4 and Lesson10 are upgraded in place. Main, production,
Payload Admin colors and the email flow are outside this change.

## Authoritative content

The mapping is GitHub task comment7902160538. The 11 lesson files come from
`aharonyaircohen/the-waters` commit`c09410b83c91f0203469e6a965025507aed5c568`,
`courses/chronic-dehydration-1/lessons/`. Fixtures preserve the original bytes
except em/en dashes, which become ASCII hyphens. Hebrew maqaf stays unchanged.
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

Unit0 retains the visible legal placeholder awaiting Adv. Peleg. The shared
Lexical builder preserves headings, emphasis, links, ordered/nested lists and
quotes. Source prose is compared to the resulting body before import. Existing
sample formatting remains supported.

## Guarded staging import

The reserved course must have the expected slug, title and description. The
existing Lesson10 must match the exact approved sample or a completed planned
unit. Its ID and position remain; its title becomes the authoritative video1
title and its body combines files01+02. All targets are validated before writes,
including uniqueness, attachment/schedule absence and protected IDs. Unexpected
content aborts. The importer resumes exact partial work without deleting data.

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
