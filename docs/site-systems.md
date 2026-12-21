# Systems domain

`/systems` renders the shared CMS ContentPage inside the unified site shell.
The staging deployment seed inserts its SitePage only when missing, including
when an existing page is an editor draft. Hero, guide image card and domain links
use the existing hero/cards/richText sections and brand tokens.

Copy: existing home systems description and link label, manual guide title,
existing menu label “מערכות ומדריכים”, water title and catalog title. New copy
placeholders: **0**. Images reuse the water image URL/alt/credit already in the
repository seed (Shifaaz shamoon / Unsplash, see site-image-credits.md); the image
is contextual water imagery, not a photograph of the assembled system. No new
external assets. The manual's canonical existing route remains
`/systems/manual-ro-vortex`. The brief’s `the-waters/systems/manual-ro-vortex`
identifies the guide source repository path (recorded in content/manual-ro-vortex.json),
not an additional public route.

Acceptance: `tests/site-systems.test.mjs`, insert-only seed integration assertions,
and `ops/qa/site-systems.cjs` (install reviewed copy under `/srv/ops/qa`). Screenshot
pairs live in the task's shots directory. Existing shell/crawl gate still applies.

Single-card desktop images are positioned within the photo cell so intrinsic
portrait dimensions cannot enlarge the grid row. The real-CSS offline browser
regression is `node ops/qa/site-systems-layout.cjs site/site.css`; staging acceptance
also limits the desktop card height to 700px.

## Reusable detail template

Published CMS articles now resolve at `/systems/[slug]`; the canonical manual URL
is unchanged. Missing/unpublished/empty records and invalid slugs fail closed in
both page and metadata. SEO overrides retain precedence; canonical URLs use the
same requested slug and configured site origin. No static manual fallback exists.

`SystemDetail` consumes the pure `systemViewModel` adapter. Supported sections get
an editorial hero, derived summary, highlighted prerequisite, responsive component
grid, assembly stepper and muted note; other documents retain generic source-order
rendering. The checked-in manual JSON is an acceptance fixture, never a runtime
replacement for an editor's CMS article. See the binding system-detail contract in
`DESIGN-SPEC.md` for fidelity, typography, media and checklist rules.

No current component has photography. Future verified presentation media may be
passed as `images: Record<componentIdentity, URL>`; invalid or failed media falls
back to the decorative technical SVG. `validPublicImage` remains intentionally
restricted to contextual stock photography, so product media has its own narrow
`safeComponentImage` validator. This adds no schema fields or asset claims.

Checklist controls are optional (`checklist={false}` omits them), use the original
component name and are distinct from product links. Personal state is versioned
and scoped by slug/content/entry identity; no order is submitted or inferred.

Local validation:

```sh
npm run typecheck
npm run lint
npm run test:unit
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  SYSTEM_DETAIL_SHOTS=/path/to/job/shots node ops/qa/system-detail.cjs
```

The QA runner also accepts `SYSTEM_DETAIL_REPO`, `SYSTEM_DETAIL_RESULTS` and optional
`SYSTEM_DETAIL_BASE_URL` (staging only). Parent installs the reviewed runner under
`/srv/ops/qa` and performs staging/independent review gates. No CMS fixtures are written.

## Hydrogen demo source update

`content/manual-ro-vortex.json` is copied in full from the approved `the-waters`
README on `feat/update-bwt-solo-max-link`, including hydrogen connection, ORP
observations and limitations, and safety. The preferred powered system is
BWT Solo Max with the approved Gordon System URL. The source's documentation-gap
list remains verbatim even though this presentation now has the supplied photo.

The real photo is copied byte-for-byte from Aharon's supplied
`manual-ro-vortex-hero.jpg` (720x1280, 63,303 bytes); no AI image is used. Its
provenance and the three approved recordings are declared in
`content/manual-system-media.ts`. None is a component product photograph.

This PR targets develop only. Leave it unmerged pending review; do not deploy
production. The insert-only deployment seed intentionally preserves existing CMS
articles. When staging is deployed, the authorized operator must update only
the existing published `site-systems` document with slug `manual-ro-vortex`,
copying the approved JSON `markdown` into its `article` field after retaining a
read-only snapshot of its current body and checking for pending editor drafts.
Preserve all metadata, visibility and unrelated records. A successful fixture
run proves the production renderer against this source, not a live CMS update.

Regression coverage: `tests/system-hydrogen.test.mjs`, existing parser/demo tests,
and the extended versioned `ops/qa/system-detail.cjs`. The browser runner uses
inert YouTube responses; actual provider availability/playback remains external.

The approved measurement paragraph contains `צריך`, ordinarily blocked by the
CMS editorial filter. `hasForbiddenSystemCopy` exempts only a byte-exact canonical
article on slug `manual-ro-vortex`; metadata, other systems and altered articles
retain the original filter. Manual link validation and all access/lifecycle
controls still run. Regression tests exercise exact and near-match cases.
