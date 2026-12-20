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
