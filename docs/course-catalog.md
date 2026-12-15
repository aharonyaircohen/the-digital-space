# Public Course catalog

`/courses` selects only the `catalog` projection of Course records whose
`catalog.display` is `open` or `comingSoon`. `hidden` (the default) and unset
values never appear, including for signed-in administrators. This explicit
catalog publication decision is independent of Course/lesson publication: it
publishes the marketing metadata only. Course access, readiness checks,
enrollments, and lesson content retain their existing rules. Complete public
metadata includes title, description, image, format, status label, button and
destination; incomplete projections are omitted. No editorial-card fallback is
used. Set display to `hidden` while preparing a new catalog entry, then select
`open` or `comingSoon` when ready to expose it. The SitePage owns ordered
sections/heading and retains native draft/publish.

Chief approved the independent display decision on 15 December 2026. The single
staging-only `site/seed.ts` creates two new Course records under stable slugs
`site-catalog-masa` and `site-catalog-water`, with draft Course state and explicit
catalog display. These link to the permanent journey and water updates pages,
never learner lesson routes. It creates no lessons and changes no existing
Course, user or enrollment. Course4 remains a hidden draft. Reruns preserve
existing entries and editor changes. All temporary Hebrew copy is in that seed;
image licenses are in [site-image-credits.md](site-image-credits.md).

The seed also appends a missing `/courses` menu link and fills a missing home
explore CTA. It preserves all existing copy/links and skips pending drafts.
These are bounded additions to published CMS documents, not wholesale reseeds.

Verification: `tests/course-catalog.test.mjs` covers query/projection, explicit
visibility, incomplete metadata, copy restrictions and additive schema.
`tests/catalog-preview-fixture.ts` requires an explicitly acknowledged, empty,
owned loopback database. It proves reversible migration, protected courses1–4
byte invariance, idempotent seeding, independent catalog visibility, and unchanged
lesson publication readiness without creating fake lessons. Never run this
fixture against staging or production.

`ops/qa/course-catalog.cjs` checks production-built pages at375/390/1280 in both
themes, decoded images, RTL/overflow, both destinations, home navigation and axe.
A local synthetic learner token additionally verifies catalog→library→catalog.
The staging runner permits reads only and never submits signup/registration.
