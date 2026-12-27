# Staging system journeys

KOD-233 / tasks#38 / ask-ju7ph7 permits real authentication on the exact Staging
host while prohibiting every business-data mutation. Login/logout can persist
Payload authentication state; this suite makes no claim of zero authentication
writes. No courses, lessons, enrollments, waitlist entries, media or emails are
created or modified by forwarded browser requests.

The run logs into the Staging gate once, in its first isolated context, to avoid
consuming the shared five-logins-per-15-minute limit. After the unlocked root
settles and before any learner/Admin login, Playwright captures `storageState()`
without a path. This gate-only snapshot stays in memory and seeds the seven later
contexts. Each later initial `/` must return HTTP 200 with no gate form; only the
first context receives the single initial 401 exemption. Failed bootstrap never
retries the gate login. Account login/logout remains per journey; account cookies
are never copied back into the shared snapshot. No storageState, cookies or
secrets are written to disk or logs.

Four journeys run in fresh contexts at 1280×900 and 390×844:

1. Unlock the real Staging gate and inspect `/`, `/courses`, `/water`, `/systems`:
   HTTP 200, Hebrew RTL, visible headings and no horizontal overflow.
2. Log in as the existing learner, open `/learn/4`, switch lessons with matching
   URL, title and selected row; use and reopen the mobile lesson drawer. Log out
   in `finally`, including after assertion failures. No playback/completion click.
3. Inspect `/courses/masa-banishima`, require its real same-origin waitlist CTA,
   follow it and inspect the active empty form or source-defined closed status.
   Never fill or submit the waitlist.
4. Log in as the existing Admin, inspect dashboard, Courses and Users; inspect
   Waitlist entries when its dashboard navigation is present. Verify English LTR
   chrome, excluding authored table-cell content but retaining controls. Log out
   in `finally`. Never open create/edit views or activate mutation controls.

## Readiness and request drain

Each isolated context replaces the old fixed 500ms sleep with an in-flight
tracker around `handleRoute`. Each request is registered synchronously and stays
pending until both its route handler and the browser `requestfinished` or
`requestfailed` event complete, so delayed response diagnostics precede the final
error check. Unexpected handler failures set `state.errors` without unhandled
rejections, and `state.settleRequests()` drains all tracked work with
one absolute 30s deadline, bounded timer cleanup and re-checks for work arriving
during the drain. A drain timeout sets `state.errors` and fails the journey.
After the gate, the root must show visible `main`, no busy/loading UI and a
completed drain before the journey starts; the same drain runs before closure
and the final errors check.

Journeys wait for settled UI before every navigation and logout: visible
`main`/headings plus no `[aria-busy="true"]` or loading `[role="status"]`, then
the routed drain. Learner checks settle after the initial `/learn/4` view and
after the final lesson UI; waitlist checks settle before following the CTA and
after inspecting the form/closed state. Admin waits on its single dashboard
visit for the loading fieldset to disappear, the compact overview
(`data-course-overview="compact"`) to be visible without an overview alert and
navigation to be visible before discovering the optional collection; every
collection view waits for no busy UI plus a visible table or no-results state
before draining. Browser UI waits are bounded (8s for idle UI, Playwright's
15s default locator waits) and independent of the 30s drain.

Unexpected console errors, page errors, 401s, 5xx and guard denials fail a journey.
Both viewports run even if desktop fails; failures are aggregated afterward.
Only the initial gate's single expected 401/resource console diagnostic is exempt.
Each journey reports PASS/FAIL; any failure sets a nonzero exit status. Automatic
progress view/position/duration requests remain blocked. Only a strictly matched
course-4 automatic `view` POST in learner scope and its correlated exact browser
abort diagnostic are expected, counted and reported without failing navigation.
Other mutations, malformed bodies, different courses, transport errors and
unrelated console errors remain fatal. No successful progress response is mocked.
External playback and unreviewed dependencies remain blocked and their failures are reported.
Progress persistence and playback are unverified.

## Target and request boundary

Only `https://course-hub-private-preview.onrender.com` (optional target trailing
slash) is accepted. Production, `gameofcreation.tech`, other hosts, loopback,
noncanonical spellings and CLI overrides are refused before network-capable loads.
There is no bypass environment flag.

Only three exact POST paths may be forwarded on that origin, without query,
encoding, trailing slash or redirects:

- `/_staging-gate/login`, only in the gate scope.
- `/api/users/login`, only in learner/Admin authentication scopes.
- `/api/users/logout`, only in the logout scope.

Every other non-GET/HEAD request is blocked in every scope, including OPTIONS,
progress, waitlist submission and all business-data mutations. GET/HEAD use the
reviewed document/static allowlist, including `/about` and `/learn` with the
same strict `_rsc` prefetch keys as other reviewed documents. Literal parentheses
are accepted only in `/_next/static/` assets; encoded paths, traversal, backslashes
and asset query strings remain blocked. External GET/HEAD requests require the
browser's image resource type and an exact canonical HTTPS host:
`images.unsplash.com`, `i.ytimg.com`, `img.youtube.com`, `gravatar.com` or a
subdomain of `gravatar.com`. External scripts, media/playback, alternate ports,
credentials and every other external host remain blocked. No image proxy is
allowed. The allowlist also permits three query-free Admin-scope startup
reads: `/admin/api/users/me`, `/admin/api/email-job-heartbeat`, and
`/admin/api/course-overview`. Source inspection confirms the latter two use
SELECT-only summary reads; Payload me reads the existing user and token metadata.
Learner scope additionally permits only
`/admin/api/survey-placement-list?course=4&lesson=<positive-safe-integer>` with
that exact query shape. Source inspection confirms SELECT-only placement/response
reads (with shared locks and transaction settings), without response submission.
Unknown APIs, edit pages, protected courses,
logout GETs and image proxies remain blocked. Service workers and WebSockets are
blocked. Browser fetch authentication uses the same context route; there is no
APIRequestContext/Node transport bypass. Login verifies matching identity/role
and the real browser authentication cookie; logout verifies that cookie is gone.

Transport always uses `maxRedirects: 0`. All 3xx responses are refused except the
gate's exact 303 to root, normalized locally to 200 while preserving cookies;
the runner then navigates explicitly to root. Auth redirects never escape into
browser redirect chains.

## Verification and live execution

```sh
export PATH=/root/.local/share/fnm/node-versions/v24.22.3/installation/bin:$PATH
npm run typecheck
npm run lint
npm run test:staging-system:guard
npm run test:unit
```

Live runs accept optional `STAGING_GATE_PASSWORD`, `STAGING_LEARNER_PASSWORD`,
and `STAGING_ADMIN_PASSWORD`, each defaulting to `WEB_APPS_PASSWORD` when unset.
Explicit blank values fail closed. They also require
`STAGING_LEARNER_EMAIL` and `STAGING_ADMIN_EMAIL` identifying the existing accounts.
The brief's masked defaults (`r***@gmail.com`, `a***@gmail.com`) are retained as
placeholders; the runner refuses them before loading Playwright. Supply actual
addresses via environment rather than guessing identities or consuming failed
login attempts. Missing/blank password also refuses before browser/network loads.

Run `npm run test:staging-system` with shared
`NODE_PATH=/srv/ops/qa/node_modules` and
`PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers`. Optional
`STAGING_SYSTEM_BASE_URL` accepts only the canonical Staging target.
Live acceptance was verified before merge; see the tasks#51 acceptance note below.

Output uses fixed labels/counts, never identities, credentials, cookies or raw
errors. Playwright DEBUG/PWDEBUG are cleared. No traces, HAR, video, on-disk
storage state or persistent browser artifacts. Nine-minute deadline. Browser routing is not a
process-wide egress sandbox or proof about server-side GET side effects.
Guard tests use in-memory tripwires/fake routes without browser/network fixtures.
Deterministic deferred-promise tests (no wall-time sleeps) prove that an actual
isolated context cannot close or snapshot while an allowed routed fetch is
pending, that delayed success passes and delayed transport/HTTP 500 failures
are captured (including a response arriving after route completion), that new
requests cannot reset the drain deadline, and that its timer is cleared. Admin
dashboard readiness gates optional collection discovery
without a duplicate dashboard visit.
Independent Security review remains mandatory before merge.

Offline regressions cover route-group assets, reviewed prefetch documents, exact
image hosts and resource types, eight isolated contexts with one gate login and
one pre-account in-memory snapshot, failed/expired gate state without retry,
later fatal 401/5xx responses, and run-wide gate-session dispatch.

KOD-233 follow-up: article media reads are limited to a single image filename
under `/admin/api/site-article-media/file/`, with no query or exactly
`prefix=articles`. Other image query parameters remain blocked until reviewed.
Only Next static paths accept `%5B`/`%5D` (case insensitive). Complete Next
catch-all segments such as `[[...segments]]` are inert route names; all other
double dots and every other path escape remain blocked. Mutations stay blocked.

The routing transport passes `request.allHeaders()` explicitly to `route.fetch()`.
Chromium can omit Cookie during navigation interception and attach cookies later
at the network layer. When absent, leave Cookie unset so the route's isolated
BrowserContext supplies its own URL-scoped cookies; an explicit empty Cookie
would erase the authenticated session. Present headers are forwarded unchanged.
Raw paths that URL parsing would normalize are refused before any allowlist
decision. Cookies are never copied between journeys, persisted, or logged; login
identity checks and refusal of authentication redirects remain in force.

Offline follow-up regression command:
`node --test ops/qa/staging-system-tests/*.test.cjs tests/staging-system-fix2.test.mjs`

A loopback-only Chromium fixture also exercises the real `authenticate()` /
`logout()` helpers and routed cookie headers through a real HTTP server:
`NODE_PATH=/srv/ops/qa/node_modules node --test tests/staging-system-session.browser.mjs`.
It uses synthetic cookies and credentials and never connects to Staging.
The fixture verifies login followed by `/learn/4` navigation, logout, root and
Admin cookie path filtering for navigation and fetch, and an isolated anonymous
context with no cookie leakage. Live journey acceptance is a separate check.

Admin-only GET reads additionally allow `/admin/students` and
`/admin/waitlist-conversion`, with an optional single validated `_rsc` cache key,
and the courses/users/course-waitlist-entries Payload collection endpoints.
Collection queries accept bounded numeric depth/limit/page, boolean draft, field
sort and explicit comparison filters under `where[...]`; duplicate or unknown
parameters are rejected. URLSearchParams ignores empty trailing query segments.
These additions reject HEAD and every mutation method, and all non-Admin scopes.
Admin alerts may be ignored only for an empty childless DIV without label/title
attributes, or the exact dashboard heartbeat text outside the compact overview.
Offline browser regressions reject labeled, titled, icon/image and non-DIV empty
alerts on dashboard and each collection at both 1280px and 390px.

Before Admin logout, the runner navigates to the reviewed public root, unmounting
Payload table relationship providers, then waits for idle UI and drains routed
requests while authentication remains valid. Payload RelationshipProvider uses a
100ms debounce before its depth=0/draft=true/limit=250 relationship GET. Its
non-OK branch does not consume the response body; a fulfilled 403 can therefore
remain without a browser completion event. Unmounting before cookie revocation
prevents that race without changing the 30s drain or ignoring errors.

Tasks#51 live acceptance against Staging develop `0ab3d824` passed **4/4** on
2026-12-26, from 16:57:01 to 16:58:23 UTC (18:57:01 to 18:58:23
Asia/Jerusalem), using Node 24.22.3 and runner commit
`984f46574a60c7d78d2372080bcb62292ed7ec51`. The full suite ran once after
the Admin lockout window: public pages, the dedicated course-4 learner, the real
course/waitlist, and Admin all passed at both 1280×900 and 390×844; exit code 0.
The active waitlist was inspected without submission. Each learner viewport
reported two expected blocked automatic view requests; progress persistence and
playback remain unverified. No assertions, timeouts or allowlists were relaxed.

The verified environment mapping uses variable names only:

- `STAGING_GATE_PASSWORD` ← `WEB_APPS_PASSWORD`.
- `STAGING_ADMIN_PASSWORD` ← `WEB_APPS_PASSWORD`.
- `STAGING_LEARNER_EMAIL` ← `STAGING_TEST_USER_EMAIL`.
- `STAGING_LEARNER_PASSWORD` ← `STAGING_TEST_USER_PASSWORD`.
- `STAGING_ADMIN_EMAIL` identifies the approved existing Staging Admin.
- `STAGING_SYSTEM_BASE_URL` selects the canonical Staging target above.
- `NODE_PATH` and `PLAYWRIGHT_BROWSERS_PATH` select the shared QA installation.
- `EMAIL_SENDING_ENABLED` remains disabled.

Writer: Codex; reviewer: none. Independent review remains required before merge.

### Primary failures and cleanup

Authenticated journeys revoke a session only after authentication succeeds.
Drain and logout failures are retained alongside the primary journey failure in
an `AggregateError`; viewport failures retain their underlying causes. Cookie
removal remains mandatory after a successful logout. Failed authentication never
runs the protected journey or an unauthenticated logout.

The earlier learner blocker was a fixture mismatch: the demo viewer was enrolled
only in course 1, outside this runner's scope. The verified run used the dedicated
Staging QA learner enrolled in course 4. The earlier Admin 401s followed attempts
with a different password and the resulting ten-minute login lockout. Waiting
until after 16:57 UTC and using the mapping above resolved live authentication;
no course access expansion or cleanup relaxation was required.
