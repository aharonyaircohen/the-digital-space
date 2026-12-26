# Home and About

The approved 19 December 2026 copy lives in `site/home-about-copy.ts`; the verbatim
approval is retained in `tests/fixtures/home-about-approved.md` for independent
copy checks. `approvedHomePage` is a public, immutable projection in the existing
page loader. It applies to already seeded `/home` records as well as new seeds,
removes the old author section, and keeps drafts and unrelated editorial content
intact. Home-only catalog descriptions preserve offering visibility, links,
images and enrollment state. Signed-in learners retain their learning primary
action and the same About secondary action.

`/about` uses the learner layout, shared metadata builder, semantic tokens and
existing Hebrew typography. Its Home breadcrumb is owned by the shared breadcrumb
resolver. The global footer retains one desktop row; the About link has a 44px
minimum target. Article author links now point to `/about` instead of the removed
Home fragment. The contact is rendered verbatim from the approval, isolated LTR
inside the closing paragraph, with a matching mailto destination. No mail is sent.

Run `node --test tests/home-about.test.mjs` and, with the established Playwright
environment, `node --test ops/qa/ux-p1-home-about.browser.test.cjs`.
The browser proof renders the real routes, header, footer and breadcrumb with
synthetic CMS/auth reads and actual CSS at 390/1280 in light/dark. It checks every
approved paragraph, navigation, canonical/social metadata, RTL, overflow, target
sizes and footer geometry. Screenshots mask contact addresses. This fixture is
not a claim of staging deployment or live CMS verification.

The installed read-only runner supports the same acceptance against loopback or
the exact staging origin:

```sh
SITE_SOURCE=/path/to/checkout BASE_URL=http://127.0.0.1:8866 OUT_DIR=/path/to/shots \
  NODE_PATH=/srv/ops/qa/node_modules node /srv/ops/qa/home-about.cjs
```

It allows same-origin reads and approved photo-host image reads only; it never
submits forms, follows contact links, changes enrollments or sends mail.

The 22 December 2026 approval (Chief ask-6tbcyf) supersedes the earlier Home and
About body copy. Its source is retained in `tests/fixtures/approved-site-copy-cleanup.md`.
`site/page-copy.ts` applies the same immutable public projection to Water,
Systems, Courses and the journey overview. Catalog descriptions are selected by
surface in `site/catalog-copy.ts`, using the original catalog destination before
offering policy resolves the action. Existing visibility and registration rules
continue to own whether a card or action appears. Seeds use the same approved
constants and never overwrite existing editorial rows.

The six-page acceptance runner is `ops/qa/approved-site-copy.cjs`. Its browser
fixture uses the actual public data loader and renderers with deliberately old
CMS content, including the journey's embedded overview. It checks exact copy,
removed elements, navigation, RTL and overflow in 24 cells: all six routes at
390x844 and 1280x900, each in light and dark. Screenshots mask contact addresses.
This local fixture proves rendering and does not claim a staging deployment.

```sh
APPROVED_COPY_SHOTS=/path/to/shots NODE_PATH=/srv/ops/qa/node_modules \
  PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  node --test ops/qa/approved-site-copy.browser.test.cjs
```


## Homepage approval update, 26.12.2026

Homepage hero and mapped sections now follow tasks#54 and [canonical copy](brand/digital-space-canonical-copy.md). About approval and historical evidence remain unchanged. The binding homepage appendix in docs/DESIGN-SPEC.md records the section order, projection, preserved guest/learner actions, geometry and test commands. The old four-anchor homepage contract is superseded; existing catalog, domains, articles and trailing CMS sections retain their source-owned content.
