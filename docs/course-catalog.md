# Public Course catalog — prepared, rollout blocked

`/courses` renders explicitly listed, published `courses` metadata. It never uses
editorial page entries as fallback cards. The server selects only the `catalog`
projection with baseline publication visibility, regardless of learner preview
permissions. Complete public metadata includes title, description, image, format
label, status and its label, button label and destination; incomplete projections
are omitted. Existing Course state, enrollment and lesson readiness stay intact.

The existing SitePage owns the heading and ordered sections and retains native
Payload draft/publish. `catalogMetadataSeed` in `site/seed.ts` is the single source
of temporary Hebrew card copy. It is exported for the owned local proof only:
`seedSite` intentionally never creates or updates Course rows. New display fields
are nullable additive columns, without Course row DML. Image sources and licenses
reuse [site-image-credits.md](site-image-credits.md).

The prepared seed also supplies the main-menu catalog link and the home explore
section CTA for new site documents. Existing published documents and editor drafts
are not overwritten by the create-only seed. Applying these links to existing
staging documents still needs a reviewed, editor-preserving content update.

## Blocking data decision

The existing foundation requires a ready published lesson before publishing a
Course. Hidden draft water course 4 cannot be used as a public card. The task also
forbids modifying existing Course rows. Therefore the two requested live cards
cannot yet be provisioned by this branch. Authorization for new catalog-only
Course records and an intentional publication design, or a revised public model,
is required before rollout. Do not merge or deploy this prepared partial: staging
would otherwise lose its current editorial cards and show an unpopulated catalog.
No Course state/readiness rule is bypassed and no fixture lesson is deployed.

## Verification

- `node --test tests/course-catalog.test.mjs`: query scope/projection, complete
  metadata, empty results without fallback, forbidden-copy enforcement, additive
  migration and absence of Course writes in the site seed.
- `tests/catalog-preview-fixture.ts` is guarded to explicit `APP_ENV=local` and a
  loopback database, an explicit `CATALOG_PROOF_DISPOSABLE=kod-courses-owned-empty-db`
  acknowledgement and empty courses/users/enrollments before any seed or down
  migration. On that owned disposable DB it proves the migration down/up,
  seed idempotency/no Course writes, and visibility of two owned published
  fixtures while draft Course 4 stays absent. Synthetic lessons only exist in
  this isolated proof to meet the unchanged readiness rule.
- `ops/qa/course-catalog.cjs` uses production-built pages at 375/390/1280 in both
  themes, checks two cards, images, RTL/overflow, both destinations, home navigation
  and serious/critical axe. With a locally generated learner token it also
  follows catalog → library → catalog. Requests are read-only.

The local fixture is not the staging seed and must never run against staging or
production. The native admin draft/publish foundation is unchanged.
