Authenticated home navigation reuses `site/learning-area.ts` with the header and account menu. Only enabled learner accounts get `/learn` as the home hero primary action; the published primary catalogue action becomes secondary. Guests retain their exact published actions. The route uses the existing optional, per-request cached authentication reader, without creating sessions or redirecting guests.

Regression: `tests/home-learner-cta.test.mjs` covers guest/learner/disabled/admin and CMS immutability; `ops/qa/ux-p1-home-learning.browser.test.cjs` renders the actual home route and renderer with synthetic auth/CMS dependencies, exercises 320/390/1280 in light/dark and checks action priority/targets/layout. Set `UX1W_SHOTS` for screenshots. No live authentication or remote writes. No new Hebrew copy.


## Homepage approval update, 26.12.2026

Homepage hero and mapped sections now follow tasks#54 and [canonical copy](docs/brand/digital-space-canonical-copy.md). About approval and historical evidence remain unchanged. The binding homepage appendix in docs/DESIGN-SPEC.md records the section order, projection, preserved guest/learner actions, geometry and test commands. The old four-anchor homepage contract is superseded; existing catalog, domains, articles and trailing CMS sections retain their source-owned content.
