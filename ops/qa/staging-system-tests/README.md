# PARTIAL: learner and Admin journeys BLOCKED by persistent authentication writes

This suite cannot pass under the current zero persistent DB writes requirement.
Payload login persists sessions/attempt counters and can update password hashes.
Learner and Admin journeys report a fixed **BLOCKED** before browser or credential
access; their POSTs are always rejected by request policy, even in matching scoped
windows. There is no flag, environment attestation, saved session or invented
endpoint that bypasses this boundary. Retained course-4 and Admin assertion
functions require a future independently reviewed non-writing capability and code
review before dispatch. Current suite always exits **1**; never interpret it as
four real journeys passed.

Exactly four journey functions are defined:

1. Gate unlock and Public Core `/`, `/courses`, `/water`, `/systems` at 1280×900
   and 390×844: response 200, exact pathname, visible main/h1, Hebrew RTL attributes
   and computed direction, no horizontal overflow.
2. Learner course 4 at both widths: BLOCKED. Retained assertions check numeric
   lesson URL changes, current/pressed row, selected title/player heading, desktop
   named section and mobile drawer close/reopen selection. No playback/completion.
3. Real `/courses/masa-banishima` at both widths with the public contracts. Discover
   and follow its same-origin waitlist CTA only when offered; inspect the real
   card and empty active form or exact source-defined closed status. A missing
   offering logs `NOT_ACTIVE`; it does not claim an active form was checked.
   Never fill or submit. No synthetic courses or confirmation URLs.
4. English/LTR Admin dashboard, Courses and Lessons lists at both widths: BLOCKED.
   Retained chrome checks cover visible navigation/header/footer, action/filter
   controls, labels, statuses and aria/title/placeholder attributes. Only authored
   cell text is excluded; controls inside cells remain scanned.

Only `https://course-hub-private-preview.onrender.com` with optional trailing `/`
is accepted. All CLI arguments, production (including gameofcreation.tech and
subdomains), loopback and noncanonical spellings are refused before runner,
Playwright or network loading. There is no loopback override.

Offline verification (existing Node 24 and dependencies, no installation):

```sh
export PATH=/root/.local/share/fnm/node-versions/v24.22.3/installation/bin:$PATH
npm run test:staging-system:guard
npm run typecheck
npm run lint
```

To run the public/course checks against live staging, use `npm run
test:staging-system`, shared `NODE_PATH=/srv/ops/qa/node_modules` and
`PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers`. `WEB_APPS_PASSWORD` is the only
required secret, solely for the gate UI. No live execution was performed.
`STAGING_SYSTEM_BASE_URL` optionally selects only the canonical staging target.
`STAGING_LEARNER_EMAIL` and `STAGING_ADMIN_EMAIL` name planned existing test
identities; they are neither read nor dispatched today. Future reviewed login
would use `WEB_APPS_PASSWORD` and `/api/users/login` (learner),
`/admin/api/users/login` (Admin). Credentials do not resolve the write blocker.

The only forwarded POST is exact scoped `/_staging-gate/login`, a cookie-only
handler with in-memory limiter. GET/HEAD use a narrow reviewed document/static
allowlist; unknown APIs, logout/callbacks, edit/user pages, protected courses,
OPTIONS and all other mutations are denied. All fetches use `maxRedirects: 0`;
read redirects are rejected. Only the gate's exact successful 303 to the root
is accepted, locally normalized to 200 while preserving its cookies. The runner
then explicitly navigates to the guarded root. No browser-visible 3xx can escape
through a later redirect hop. Next Link cache-key prefetches are allowed only for
reviewed documents (including the header's Articles and login destinations).
No Node HTTP/fetch/APIRequestContext transport. Fresh
contexts block service workers and WebSockets before navigation. Denials fail
journeys. There is no synthetic progress success: all progress view, position and
duration POSTs are blocked. Progress persistence and external playback remain
UNVERIFIED. External dependencies are blocked, potentially causing a real public
journey failure; do not broaden policy merely to hide that failure.

Console errors, page errors and 5xx are tracked across each full journey including
gate unlock. Only the single expected initial gate 401 and its exact resource
console diagnostic are excepted. Output contains fixed labels/counts only, never
credentials, identities or raw errors. Playwright DEBUG/PWDEBUG logging is disabled.
No screenshots, traces, HAR, video,
storage state or persistent browser artifacts. Nine-minute deadline. Browser
routing is not a process-wide egress sandbox or proof about all server-side GET
side effects. No DB nonmutation measurement or live visual verification is claimed.

Guard tests use in-memory loader/network tripwires and fake routes, with no
network/browser/temp fixtures. Repository lint excludes standalone ops/qa files;
Node syntax checks and policy tests validate those files locally. Independent
Security review is still required; this partial implementation is not approval.
