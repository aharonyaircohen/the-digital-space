# Chronic dehydration course URL (tasks#100)

The enrollment entry is `/courses/chronic-dehydration/enroll`; its submit route
is `/courses/chronic-dehydration/enroll/submit`. Entry remains noindex and is
excluded from sitemap by the existing route policy. Existing course IDs,
`/learn/4`, enrollment relations and Hebrew content remain unchanged.

The old base and old enrollment URLs both return a direct 308 to the clean
entry, retaining query parameters. The old submit URL returns 308 to the clean
submit route, preserving POST method and body. Keep these legacy redirects.

The data-only migration locks courses and, if present, `_courses_v`; it rejects
multiple current identities or another parent's matching version slug before
any changes. An unfamiliar version schema fails closed. It changes only slug
fields, preserving ID, state, content and timestamps. Empty installs are a no-op;
seed creates the clean slug. Replay is safe. Rollback requires a separate data
migration. No live migration was run during implementation.

Seed, import and release lookups recognize both slug identities and abort on a
collision. Original source folder names, their manifest hashes, historical
source documentation and `.gitattributes` intentionally retain `-1`. Other old
slug references are explicit compatibility lookups, migration guards and tests.

Regression coverage: `tests/chronic-dehydration-slug.test.mjs` uses disposable
PostgreSQL 16 (`PG_BIN`) to verify replay, version collisions and enrollment ID
preservation. Redirect tests exercise single-hop query retention and real POST
body retention. Existing enrollment QA uses the clean entry and retains the
legacy base redirect check and the 390/1280 light/dark RTL capture matrix.
