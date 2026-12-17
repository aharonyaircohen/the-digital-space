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
