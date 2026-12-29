# Task98 free enrollment proof

This is a staging-only **synthetic Google** proof. `enrollment-e2e.cjs` owns the
journey; CHI9 invokes that same module as a mandatory check. It changes no app
routes, authentication policy, course content, schema or runtime environment.
The existing registration HTTP proof remains separate and still requires zero
registrations in its owned enrollment/consent/payment/redemption/send records.

## Review and deploy first

Do not run this against staging until this patch has independent review, is
merged and deployed. Do not copy repository QA files into `/srv/ops/qa` before
review. No live execution is part of the task98 implementation evidence.

After merge/deploy, use the existing CHI9 post-deploy entrypoint with the normal
baseline pointer, full staging commit SHA, output directory and credentials.
Deploy the reviewed QA module, gate, `staging-gate-auth.cjs` and registration helpers together. CHI9
creates a separate `enrollment/` screenshot directory and fails with a nonzero
regression result if prerequisites, the journey or its evidence fail. There is
no skip flag. Importing the module does not run anything.

The operator must supply an already verified deployment configuration snapshot:

- Exact origin `https://course-hub-private-preview.onrender.com`, target staging,
  `APP_ENV=staging`, service `srv-dc3hk5gu01pc73emb7n0`, matching Render hostname,
  `QA_GOOGLE_MOCK_ENABLED=true`; any supplied public URL marker must agree.
- `EMAIL_TRANSPORT=capture`, absolute private `EMAIL_CAPTURE_DIR`, explicit
  `EMAIL_SENDING_ENABLED=false`; no provider configuration or Brevo key.
- Existing admin QA credentials and both independently verified database host
  proof markers (`QA_VERIFIED_STAGING_DB_HOST`, `QA_PRODUCTION_DB_HOST`), distinct.
  These are operator attestations, not remote configuration inspection.
- Existing CHI9 registration prerequisites, including its own `QA_GOOGLE_RUN_ID`.
  Task98 always generates a separate random 128-bit run ID internally; it accepts
  no identity, course, lesson, run ID or replay override from callers.

Do not change remote environment values to make the proof pass. If any marker,
course release, outer preview access or mail condition is unavailable, stop.
For the normal outer Staging gate, supply `STAGING_GATE_PASSWORD` in the injected
runner environment, in memory only. `STAGING_GATE_ENABLED=1` requires a nonempty
password; an absent password on a gated deployment fails closed. Never place the
password in arguments, output, screenshots, saved state or source files.

Admin reads authenticate a separate in-memory gate cookie jar with one exact
GET `/_staging-gate/login?next=%2Fadmin%2Fapi%2Fusers%2Flogin` and one bounded
form POST. The client checks the released inert form, CSRF cookie/token, exact
303 relative return path and only the two expected gate Set-Cookie operations.
It never follows transport redirects, retries a failed gate password, or uses
Payload login cookies; admin JWTs remain independent of gate cookies.

The learner context is asserted empty before any gate authentication. With the
existing popup/frame/worker/WebSocket and per-hop CDP guards already installed,
it reads the exact gate form for the legacy course path and submits one exact
form/CSRF/next/password payload. CDP validates the POST response and gate cookies
before permitting its redirect. Gate requests have temporary single-use authority,
not a route allowlist. Unexpected redirects, extra cookies (including learner
session cookies), mismatched forms and failed passwords stop the journey. After
login, only the gate cookie may exist and browser storage must still be empty;
no learner or admin session is imported. Raw Playwright/transport errors are
mapped to fixed failure categories.
It does not load browser storage state or reuse an existing learner session.
Production origins and production mock markers are refusal cases only.

## Journey and evidence

1. Authenticate outer-gate admin reads when configured. Collision-check the exact run-derived KOD134 `example.invalid` email with a
   minimal admin read. Start with an empty browser context, then authenticate its
   outer gate separately and verify it still has no learner session.
2. Assert the original legacy GET response is 308 and lands on the exact enroll
   route. Capture the anonymous enrollment page.
3. Submit the real auth attempt, intercept Google authorization and abort it.
   Use that attempt's captured state with the KOD134 synthetic code. The app's
   callback creates the free enrollment and redirects to `/learn/4`.
4. Verify the learner session matches the exact derived enabled learner, never
   user 4. Independently bind that ID through admin reads. Require a complete
   unpaginated exact-one enrollment row with matching user, course 4 and
   `revokedAt:null`. Keep admin JWTs separate from the learner cookie jar.
5. Before the first `/learn/4` request continues, independently verify the
   callback identity, cookie session, active enrollment and zero side-effect rows.
   Permit one locked course4 canonical lesson ID (including bounded `_rsc`) for
   initial video hydration; all progress stays disabled. Discover released lesson order from the rendered outline. Video courses use
   the selected first video's `?lesson=<id>` URL and final written-only unit;
   document courses use first and last lesson links. Missing/changed contracts
   fail closed instead of guessing IDs. Only the two selected lessons may write
   view/completion progress. External video/media requests remain blocked.
6. Mark both lessons complete via their real controls, inspect successful JSON
   writes, reload, then revisit after repeat authentication to prove persistence.
7. Repeat the empty enrollment form POST; require 303 `/learn/4`. Repeat auth
   with a fresh state and the same synthetic subject/session identity. Verify
   exact-one unchanged enrollment ID and no extra user, payments, coupon
   redemptions, consents or email sends. No jobs/workers or mail sends are run.

Screenshots are `enroll`, `learn`, `first-lesson`, `later-lesson` × `390`/`1280`
× `light`/`dark`: 16 PNGs per successful run. Mobile is 390×844, desktop 1280×900.
The journey checks rendered theme, RTL and no horizontal overflow, uses the
shared identity masking helper, and requires nonempty screenshot files.
Output contains only fixed reasons and counts, never auth URLs, DOM, response
bodies, cookies, JWTs, passwords or identity text. The module does not delete
synthetic records; retention/cleanup needs a separately reviewed task.

Chromium CDP Fetch interception checks **every redirect hop**, including OAuth.
Playwright `context.route()` alone only intercepts the initial request in a
redirect chain and is insufficient for this boundary. Only approved same-origin
paths, exact auth state/code, bounded attempts/enrollment POSTs and exact course4
progress payloads pass. A context guard installed before page creation denies
all popup initial requests, subframes and worker requests; WebSockets are closed
without connecting. Only the original main frame reaches the per-hop CDP guard.
Redirect evidence comes from CDP Network redirect responses because combined
Playwright routing and CDP interception can hide Playwright redirect metadata.
Payload reads reuse registration assertions, translating
its legacy `/api` spelling to the app's configured `/admin/api` at the transport
boundary. No broad collection enumeration or collection write is allowed.

## Offline regression

Use Node 24.22.3 and an existing Playwright installation, for example:

```sh
ENROLLMENT_BROWSER_FIXTURES=true \
NODE_PATH=/srv/ops/qa/node_modules \
PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
TMPDIR=/path/to/job/tmp \
node --test tests/enrollment-e2e.test.mjs
```

CI explicitly runs this command in the existing browser job; it is also found
by the normal `tests/*.test.mjs` unit-test glob for browser-free contracts. The full
Chromium suite requires `ENROLLMENT_BROWSER_FIXTURES=true`, set explicitly in the
CI browser job; it fails if Playwright is missing there.
Fixtures use real Chromium but fulfill every request in memory, including
redirects; the browser additionally has DNS disabled and a closed loopback
proxy. No local server, database, staging, production or Google is needed.
Fixtures invoke the actual `buildGoogleHandlers` attempt/callback implementation,
its one-use browser cookie/state, real synthetic PKCE/nonce/identity seam and
`enrollFreeCourse` against a minimal in-memory SQL port. The video fixture makes
a real router-like RSC hydration fetch before updating history; it is not a
render of Next or the full React component. Popup initial GETs to both an external
host and a forbidden same-origin admin path, subframes and workers exercise the
context guard before transport.
Gated transport and browser fixtures cover missing/wrong passwords, changed
forms, external/unexpected redirects, unrelated cookies, fresh contexts and
secret-free result/error categories. Axe resolution tests cover missing and
non-exact versions without requiring axe at import time.
Both happy paths call the production shared lifecycle; negative mutations drive
that same lifecycle, and gate aggregation rejects exceptions/malformed evidence.
Production mock refusal tests call the unchanged auth seam and prove synthetic
credentials never fall through to a real provider.

Fixture screenshots prove runner behavior, not deployed app appearance. Actual
staging configuration, released content, persisted staging state, real Google
and the deployed screenshot matrix remain unverified until the authorized
post-deploy run.
