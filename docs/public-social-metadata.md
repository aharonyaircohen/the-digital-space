# Public social metadata coverage

`site/seo.ts` owns normalization and complete Next metadata. A public noindex page still needs every social tag. Payload Admin keeps its own root and is excluded explicitly.

`site/public-route-policy.ts` lists each page and handler separately. The gate discovers page/route files independently and compares both directions with this registry and production Next manifests. Route groups disappear from URLs; literal routes take precedence over parameters and the CMS catchall. Adding both a page and an omission in the registry fails discovery even when the catchall could match its URL.

Editorial enumeration reads every page of visible `site-pages`, `site-articles`, `site-systems`, and `site-journeys` with `overrideAccess:false` and `draft:false`. Systems reuse the visibility predicate and require a nonempty public article. New legal pages and system slugs need no menu or sitemap entry. Course marketing publication is independent of learner publication: fixture discovery keyset-paginates the public landing records and uses `offeringFromRow` / `resolveCourseOffering`, matching the marketing runtime. It does not open learner course access.

Masa overview is a permanent redirect to `/courses/masa-banishima#method`. Standalone surveys require authentication. Private preview paths stay protected, including `?step=lesson`. `/courses/dmama-haya` is disabled in production by the existing development/environment/host gates; setting the local preview flag does not enable it in a production build. Masa screening-stop redirects to the landing when registration is closed. Public course stage pages receive full tags and retain noindex; redirects and unavailable states are asserted separately.

Run the deterministic production gate with Node 24.22.3:

```sh
PG_BIN=/usr/lib/postgresql/16/bin bash tests/run-public-social.sh
node --test tests/public-route-policy.test.mjs
```

The runner creates a fresh disposable loopback database, seeds synthetic records, builds Next with webpack, starts the production server, and fetches complete responses with ordinary and Twitterbot user agents. It blocks outbound TCP for the seed, build, server, and checks, forces email sending off, and never invokes providers. Logs and owned fixture artifacts are retained for diagnosis. Ports can be overridden with `PROOF_PG_PORT` and `PROOF_APP_PORT`; extracted PostgreSQL distributions can supply `PG_SHARE`. A root invocation runs only PostgreSQL as `nobody`.

Assertions cover unique rendered tags, Twitterbot head placement, content titles, canonical/OG URL parity, OG/Twitter text and image parity, article type, robots, safe absolute URLs, and private sentinel absence. All public templates need a reachable fixture; every enumerated public URL is checked. Images must come from the owned fixture origin, have an image MIME and decodable dimensions. Served local image bytes must match committed bytes; manual v3 also must match its supplied SHA-256 and 1024×1024 dimensions. The account fixture request followed by fresh anonymous home HTML checks for cross-request identity leakage. GET requests to explicit non-HTML exclusions must not unexpectedly return successful HTML.

The required workflow job is named `public-social-metadata`. Repository branch protection must require that check through repository administration; workflow code cannot configure branch protection. Unit mutation cases prove that new unclassified static routes, missing tags, relative images, stale inherited titles, incomplete Twitter cards, and false protected classifications fail. Fixtures add new legal pages and systems absent from menus automatically.

This gate bounds its guarantee to discovered templates, fixture records, and configured lifecycle states at the tested commit. It does not establish live CDN availability, staging readiness, browser navigation behavior, visual screenshots, platform cache refresh, or future CMS edits. Read-only staging/CDN checks and independent review remain separate release evidence; loopback image success must not be reported as live CDN verification.
