# Task98 free enrollment proof

This is a staging-only **synthetic Google** proof. `enrollment-e2e.cjs` owns the
journey; CHI9 invokes that same module as a mandatory check. It changes no app
routes, authentication policy, course content, schema or runtime environment.
The full live gate creates only this one synthetic learner. The standalone
registration HTTP proof remains available for explicit callers and offline
coverage; it is not invoked by the full live gate.

## Review and deploy first

Do not run this against staging until this patch has independent review, is
merged and deployed. Do not copy repository QA files into `/srv/ops/qa` before
review. No live execution is part of the task98 implementation evidence.

After merge/deploy, use the existing CHI9 post-deploy entrypoint with the normal
baseline pointer, full staging commit SHA, output directory and credentials.
Deploy the reviewed QA module, gate, `runner-session.cjs`, `staging-gate-auth.cjs`, visual/content-theme/shell
modules and registration helpers together. CHI9
creates a separate `enrollment/` screenshot directory and fails with a nonzero
regression result if prerequisites, the journey or its evidence fail. There is
no skip flag. Importing the module does not run anything.

The operator must supply an already verified deployment configuration snapshot:

- Exact origin `https://course-hub-private-preview.onrender.com`, target staging,
  `APP_ENV=staging`, service `srv-dc3hk5gu01pc73emb7n0`, matching Render hostname,
  `QA_GOOGLE_MOCK_ENABLED=true`; any supplied public URL marker must agree.
- `EMAIL_TRANSPORT=capture`, absolute private `EMAIL_CAPTURE_DIR`, explicit
  `EMAIL_SENDING_ENABLED=false`; `EMAIL_PROVIDER` unset or exactly `log`; no Brevo key. Empty strings, other
  values, casing variants and whitespace are refused.
- Existing admin QA credentials and both independently verified database host
  proof markers (`QA_VERIFIED_STAGING_DB_HOST`, `QA_PRODUCTION_DB_HOST`), distinct.
  These are operator attestations, not remote configuration inspection.
- `TEST_USER_EMAIL` / `TEST_USER_PASSWORD` remain dedicated existing learner
  credentials for visual/content-theme checks. The shared admin comes only from
  the existing root-owned 0600, single-link, non-symlink admin QA credential file
  (`visual-baseline-admin.cjs`); it must prove matching email, admin role,
  `testUser:true` and `disabled:false` in login JSON and `/users/me`.
- No separate `QA_GOOGLE_RUN_ID` is required by the full gate.
  Task98 generates a random 128-bit run ID internally; it accepts
  no identity, course, lesson, run ID or replay override from callers.

Do not change remote environment values to make the proof pass. If any marker,
course release, outer preview access or mail condition is unavailable, stop.
For the normal outer Staging gate, supply `STAGING_GATE_PASSWORD` in the injected
runner environment, in memory only. `STAGING_GATE_ENABLED=1` requires a nonempty
password; an absent password on a gated deployment fails closed. Never place the
password in arguments, output, screenshots, saved state or source files.

The full gate owns one in-memory `runner-session.cjs` instance. Before **any**
login it samples the public `/healthz` route with manual redirects and a 60-second
request timeout: three consecutive 2xx/3xx responses, each within 10 seconds,
spanning at least 60 seconds. Samples are spaced by 30 seconds; a slow/error
sample resets the consecutive window and ten failed-window samples stop the run.
A hard 360000ms wall deadline aborts in-flight health requests and bounds delays.
The report includes readiness elapsed time/sample status and elapsed time, plus actual
outer-gate/admin fetch POST counts including failures and early returns, without secrets.
No cookie or authorization is sent during warmup.

After warmup, one gate form GET and one bounded POST establish the outer session.
The existing released-form, CSRF, exact relative 303 and Set-Cookie validation
remain unchanged. Gate failure is sticky: no password retry or gate refresh.
Only that validated gate cookie is imported into anonymous, content-theme,
learner and shell contexts. No storage state is loaded or saved.

One shared admin login supplies the enrollment API token and all four isolated
visual admin cookie jars. Only a GET returning 401 can trigger one shared refresh;
concurrent failures join the same promise. Each operation replays at most once.
The lifetime budget is two admin login attempts, counting failures. A failed
login/refresh stays failed; 403, 429, network errors and other statuses never
trigger login retries. Every retry retains manual redirect and origin guards.

The enrollment browser is asserted completely empty before importing the outer
gate cookie, and checked again to contain only that cookie. Admin tokens/cookies
never enter it. Exact synthetic learner `/users/me` reads preserve the learner
session cookie without admin authorization; Cookie plus Authorization is refused categorically; all exact admin collection reads
use the current shared token. Existing identity, per-hop CDP, popup, frame,
worker, WebSocket and bounded-write guards remain in force.

Execution order is enrollment (16 screenshots), content-theme (20 captures),
visual/axe (the complete 48-cell matrix). Direct JS runs stop at that boundary.
The shell wrapper adds public-only eight-shard shell coverage using the same gate
session, without learner3 credentials or protected course reads. The standalone
broad shell crawl remains a separate flow. Content-theme denies every page write,
including learner6 view-on-mount progress; E2E writes belong only to its fresh learner.

Standalone exported helpers retain their existing staging/origin/prerequisite
and browser freshness contracts. Explicit standalone enrollment with its own
transport retains its strict isolated browser gate flow; the shared-session
path is selected by the full orchestrator, not by a skip-auth environment flag.
Raw Playwright/transport errors are mapped to fixed failure categories.
Production origins and production mock markers are refusal cases only.

## Journey and evidence

1. Complete warmup, authenticate the shared outer gate and dedicated admin.
   Collision-check the exact run-derived KOD134 `example.invalid` email with a
   minimal admin read. Start with an empty browser context, import only the
   shared outer gate cookie and verify it still has no learner session.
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
   Observe and block the first exact course4 initial `view` POST emitted by the
   ready mounted LessonProgress effect. Pin its numeric lesson ID immutably;
   no view is executed and no progress counter or ownership is granted. Valid
   course4 canonical GETs (including bounded `_rsc`) wait at most 15 seconds for
   that observation, then only the exact pinned ID may pass. All progress stays disabled. Discover released lesson order from the rendered outline. Video courses use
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

The same CI enrollment command imports the shared-session and full-gate offline
suites. Mocked fetch tests cover actual phase orchestration, one gate login,
admin budgets including failure/concurrent 401 cases, no 403/429 retries, warmup
ordering/window resets, and learner/admin isolation. An intercepted Chromium
case drives the actual orchestrator with the actual enrollment lifecycle and
asserts one unique synthetic learner across repeat auth, 16 screenshots, one
admin login, one outer gate login and zero browser gate POSTs. Visual and
content-theme setup tests exercise their real loops with the shared session.

### Full-run learner session contract (tasks#98 correction)

Only the fresh learner created by the real enrollment lifecycle may authenticate
learner captures in the full runner. After repeat identity, exact-one enrollment,
side-effect, completion and all 16 screenshot assertions pass, the lifecycle adopts
its Google session into the private in-memory runnerSession capability. Each of the
four visual signed-in contexts and sixteen content signed-in contexts independently
GETs `/me` with that Google cookie, requires the exact trusted ID/email, enabled
learner role, then imports only that cookie and the outer gate. No native learner
login or test-login POST is permitted in a full run: these persist Payload sessions
even for existing test users. Signed-out contexts receive only the gate; admin
contexts remain separate (one login, at most one refresh on 401).

Candidate expected learner identity comes from enrollment, never an operator ID or
learner6. The accepted allowlist remains strictly bound to its original learner6
baseline and manifest hash. All 48 visual/axe captures and 20 content cells remain;
ordinary fresh learner appearance or demo/name gaps must fail normally, never be
rebased away. No cookie, email, token or saved storage is added to returned reports
or environment overrides. Standalone helpers without runnerSession retain their
previous explicit login behavior. No application authentication policy changed.

### Sanitized failure diagnostics (tasks#98)

The top-level gate reason remains `enrollment-e2e-failed`. On failure,
`gate-result.json` and the counts/status stdout record additionally contain
`enrollment.diagnostic = {step, reason}`. Both values use the closed literal
vocabulary in `enrollment-diagnostics.cjs`; arbitrary exception messages,
URLs, query strings, response bodies, identity data, cookies and tokens are
never copied. Unknown messages become `enrollment-browser-failed`, browser
`TimeoutError`s become `browser-timeout`, malformed lifecycle evidence becomes
`enrollment-result-invalid`, and uncaught lifecycle exceptions become
`enrollment-lifecycle-exception`. Success exposes only the four validated counts.

Steps distinguish prerequisites/setup, legacy redirects, enrollment capture,
Google attempt/callback, identity binding, enrollment row, side-effect audit,
lesson discovery, learn capture, first/later lessons, repeat enrollment/auth,
and final persistence. An asynchronous intercepted binding error retains its
original step/reason even if the foreground navigation subsequently fails.
A diagnostic describes the failed check; it does not by itself establish an
application defect or prove that prior side effects did not occur.

Marked speculative requests are rejected immediately. Headerless speculative
reads cannot select a lesson: only the blocked mounted initial-view attempt,
after independent identity/enrollment binding, supplies the immutable ID.
This observation is not saved-progress evidence. It relies on the existing
ready VideoCourse mounting LessonProgress for its active selected video; a
prefetch alone does not mount a different LessonProgress. Fixtures model these
independent effects, rather than awaiting prefetch before emitting the view.

The CI enrollment suite imports `enrollment-diagnostics.test.cjs` and exercises
actual gate-result/stdout serialization with known, unknown, malformed and
throwing lifecycle outcomes, plus per-step negative browser mutations. Run it
with the repository-pinned Node 24, `ENROLLMENT_BROWSER_FIXTURES=true` and the
existing QA Playwright installation, as documented above.


### Canonical readiness and speculative reads (tasks#98 follow-up)

Any `Next-Router-Prefetch` header presence is speculative, regardless of value
(including `1`, `2`, `3`, empty or future values), with case-insensitive header
names. Existing `Purpose`/`Sec-Purpose` prefetch checks also remain enforced.
These requests are denied before they can bind a canonical lesson, both before
and after the initial mounted view.

Video discovery shares a 15-second deadline for the selected first outline
button and the committed canonical URL. It requires the exact staging origin,
`/learn/4`, exactly one positive bounded `lesson` query, no extra query or hash,
and equality with the ID observed from the blocked initial mounted view.
A cached canonical replacement needs no new canonical GET.
The first outline button must be enabled and still selected and visible after URL readiness.
Discovery keeps the callback mount instead of reloading during replacement.
Neither GET arrival order, the URL nor the DOM can assign the observed ID. Missing commits,
wrong IDs, duplicate queries, wrong courses and changed selections fail closed;
identity/enrollment binding still precedes hydration and progress authority
still follows successful outline discovery.

The existing enrollment CI command also imports
`ops/qa/enrollment-readiness.browser.test.cjs`. This offline Chromium coverage
fulfills requests in memory, disables DNS and uses a closed loopback proxy.
It tests prefetch values `1`/`2`/`3` and headerless reads in both arrival orders,
GET-before-view deferral, cached commit with no GET, and a URL commit delayed
until after network idle, bounded missing/wrong commits, malformed queries and
selection changes. Unit coverage includes mixed-case headers and unknown/empty
values. Fixtures verify runner behavior; deployed app timing remains unverified.


### Lesson hydration and player readiness (tasks#140)

Next webpack static chunks include route groups such as `(learner)` and dynamic
segments such as `[courseId]` (also percent encoded). The same-origin GET
allowlist admits these characters only beneath `/_next/static/`; ordinary
assets, paths, query restrictions and all write/identity guards stay unchanged.
Blocking those chunks prevents hydration, leaving the server-rendered outline
buttons disabled before any mounted view POST or canonical replacement occurs.
The offline lifecycle now requires a route-group chunk to enable its video UI.

Discovery reports separate closed failure names for first selection, mounted
view observation and canonical URL commitment. Lesson navigation, view responses,
completion controls/responses and persistence have named timeout failures too.
Video readiness activates the selected video's local player and requires a
visible, valid youtube-nocookie embed iframe. All external scripts, subframes and
media remain blocked; the app's local fallback iframe is sufficient. This proves
player mounting, not remote player loading or actual YouTube playback.
An authorized standalone branch proof may run from a temporary module copy
against an existing Staging deployment without installing QA files or deploying.
