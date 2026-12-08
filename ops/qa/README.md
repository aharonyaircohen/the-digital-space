# portal-post-deploy-qa

Fixed, model-free post-deploy QA for the portal. This package replaces model-based Hermes KOD-43 for routine post-deploy QA.

## What it checks

- Q2-A (`Q2_ONLY=lesson-names`): staging-only, read-only lesson-name checks at 390/1280 in light/dark. Keyboard-open the mobile lesson drawer; compare every visible row's whole DOM label with its browser-computed accessible name, including number/current/status/duration and retained completion information. No lesson choice, playback, progress write or submit beyond test login; isolated mode runs only this case.
- Signed-out: `/api/health` is 200; `/api/health/deep` without token is refused (401 when configured); `/api/health/deep` with `Authorization: Bearer <HEALTH_TOKEN>` succeeds (prod: 200 + JSON status ok; staging: 200, or 503 only when JSON `status` is `degraded` because staging has no outbox cron; an absent `lastRun` alone does not pass).
- Key pages load successfully and are screenshotted: `/`, `/courses/masa-banishima`, `/login`. For `/`, a signed-out 307 to `/learn` followed by a redirect to `/login` is expected: a final `/login` or `/auth` path with a successful load (final HTTP 200) counts as OK. If `/` ever stays on a marketing landing instead (200 on `/` or `/courses/masa-banishima`), that is also OK.
- Landing/consent text split: on the main marketing page `/courses/masa-banishima` require the footer `עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי` (trailing period optional); the long safety notice is not required there and its absence does not fail that page. On the consent step `/courses/masa-banishima/consent` require BOTH the exact safety notice `הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.` and the footer. The consent page is checked with GET only: no form fill or submit, and `POST /courses/masa-banishima/consent/submit` remains blocked. Both pages are screenshotted.
- Q2-C (`MODE=menu-focus`, `Q2_ONLY=menu-focus`): read-only, staging-only keyboard focus check of the marketing landing nav panel — 390px light/dark (Enter/Space open, Tab and Shift+Tab traversal, focus leaving the panel closes it without stealing focus, Escape and trigger keyboard close return focus) and 1280px light/dark (panel hidden, no overlay, no body scroll lock); screenshots named by theme and width; no login, no writes, no mocked playback. Isolated mode runs this case alone before every existing step and exits with its result.
- Consent closed state: when `/courses/masa-banishima/consent` shows the exact closed notice `ההרשמה למחזור הבא תיפתח בקרוב`, a 200 GET with the footer passes; otherwise safety + footer + 200 remain required.
- Signed-out `/`: no safety/footer text is required when it redirects to login, but the page is still screenshotted. If it stays on a marketing landing, the footer is checked on that final page.
- Signed-out `/learn` redirects to `/login` or `/auth`.
- Signed-in (mobile 390x844 and desktop 1440x900, light and dark = 4 combinations): login, `/learn` loads, the theme radiogroup `role="radiogroup" aria-label="ערכת צבעים"` is visible/enabled, initial matches color scheme, clicking the target radio choice (`data-theme-mode` / `value` = raw `system|light|dark`) updates attr/choice/localStorage `tdspace-preview-theme`, reload persists. Duplicate groups (header/drawer) are handled by using the first visible enabled group. Screenshots for initial/toggle/reload.
- Signed-in survey/U11 (one extra desktop 1440x900 light session and one mobile 390x844 light session): login via the same prod vs staging entry (prod `/login/test?next=/learn`, staging `/login?next=/learn`), then discover the enrolled course id from `/learn` as the first numeric path segment of a link whose pathname is `/learn/<digits>` or `/learn/<digits>/...` (never `preview` or any non-numeric id; relative and absolute hrefs handled; never hard-coded).
  - Prod: `GET /learn/{id}/survey` with **no** `preview=` query (`preview=` is never opened on prod in this QA); visible rendered text (`document.body.innerText`) must include exactly `השאלון עדיין לא נפתח`. Then the course page `/learn/{id}` is opened: visiting the survey must not activate anything — `#survey-comparison` is not required; if present from prior data it is screenshotted and its approved labels are checked (heading `כך דירגת בפתיחה ובסיום`, columns `שאלה`/`פתיחה`/`סיום`). Survey and course page are screenshotted. Nothing is written to prod beyond the existing allowed login POSTs.
  - Staging: preview is staging-only in this QA. Course-page test-user links `תצוגה מקדימה: שאלון פתיחה` and `תצוגה מקדימה: שאלון סיום` are preferred if visible; else exact URLs `/learn/{id}/survey?preview=before` and `/learn/{id}/survey?preview=after` (query exactly `preview=before` / `preview=after`, no extra keys). Each preview asserts the alert `תצוגה מקדימה למשתמש בדיקה. התשובות לא נשמרות ולא נספרות.` (this alert is part of the recorded `ok`), asserts the form (`#survey-before` / `#survey-after` or equivalent), fills every question (required and optional) with synthetic data using real Playwright user events — click a mid-scale radio per group (force, to pierce the MUI pill overlay), open the MUI Select (`role=combobox`) and choose a mid/non-empty option, `locator.fill` text inputs and textareas with a short Hebrew/Latin placeholder (`תשובה בדיקה lorem ipsum`) — then clicks the real submit (`#survey-before button[type=submit]` / `#survey-after button[type=submit]`, click error not swallowed), waits for the local thank-you (`#survey-before-thanks` / `#survey-after-thanks`, preview shows it after a short timeout, no network), and asserts no `POST /admin/api/survey-submit` was allowed through (aborted by the network guard or never sent; preview does not save). Never the admin UI, never survey date changes, never a real (non-preview) survey submit. Then the course page is always screenshotted: if `#survey-comparison` exists, assert heading `כך דירגת בפתיחה ובסיום`, columns `שאלה`, `פתיחה`, `סיום`, and that the table has data rows; if a missing-opening note is shown it must match exactly `לא מילאת את שאלון הפתיחה, לכן מוצגים כאן רק הדירוגים מהסיום.`; if the section is absent it is recorded as correctly not manufactured (U11 data not pre-seeded is not a QA failure) and a body-text note without the section is not treated as the comparison.
- T8 / GitHub issue #127 (in the same signed-in survey/U11 desktop 1440x900 light and mobile 390x844 light sessions, reusing the already logged-in page): after `/learn` discovery, a video course is found via a `/learn/<digits>` link whose href includes `?lesson=` or a course card labelled `קורס וידאו` with a `/learn/<digits>` link (never a hard-coded, `preview`, or non-numeric id; relative and absolute hrefs handled). For each of `#survey-comparison`, `#survey-before`, `#survey-after` the course URL is opened without `?lesson=` and must be rewritten by the video hydration to `?lesson=<digits>` (about 12s timeout) while keeping the original hash, and then `/learn/{id}?lesson={n}#survey-comparison` (n from the rewrite) must keep its hash. If no video course is enrolled, the already-discovered enrolled course must keep `#survey-comparison` with no `?lesson=` added, and the missing rewrite is recorded as not applicable (no video course enrolled) rather than as a QA failure. Every result is screenshotted; the survey sections may be absent from the DOM, which is not a failure, and no play/resume/theme clicks or survey submits happen.
- T12 / GitHub issue #123 (in the same signed-in survey/U11 sessions, reusing the logged-in page and video course discovery): read-only resume playback check. Opens the video course page `/learn/{videoId}`, waits for the hydration rewrite to add `?lesson=<digits>` (~12s), then navigates to `/learn/{videoId}?lesson={lesson}` as a real navigation. Installs main-frame response tracking BEFORE the lesson navigation and keeps it through the final evaluation (cleaned up in `finally`) to capture the LATEST document response; a reload to 5xx during the observation window is detected. Waits for the course-player SECTION (bounded ~10s) identified by `section[aria-labelledby$="-playing"]` (from video-course.tsx) which contains the h2 lesson title. Inside the section, the app renders EITHER the YouTubePlayer iframe (title starts with `נגן וידאו:`) when the lesson is active, OR an inactive placeholder with the button `לצפייה בשיעור` when not yet activated. The read-only check never clicks; it accepts EITHER state as healthy. The section MUST be present; if missing, the check FAILS. If the iframe is present, its src is parsed with `new URL(src, page.url())` BEFORE any hostname check; protocol-relative/relative srcs work. Hostname is classified from the PARSED URL (`youtube.com`/`www.youtube.com`/`youtube-nocookie.com`/`www.youtube-nocookie.com`) — not by substring — only to decide YouTube embed vs NOTE. If the iframe is found but not a YouTube embed (e.g. blocked), it is recorded as a NOTE and the check passes on the other criteria. If the placeholder is present (no iframe), it is recorded as a NOTE and the check passes. The `start=` value is validated from the COMPLETE parsed URL: the WHOLE value must match `/^\d+$/` before checking range `[0, 43200]`; a present-but-invalid value (e.g. `12.5`, `12junk`, `-1`, `abc`, empty) or any parse failure fails the check with `invalid-format(len=N)` in the detail where N is the ORIGINAL length of the raw start= value (never the raw value itself); absent `start=` is fine. Over an ~8s observation window the RAW `lesson` query value is captured before observation and compared on every poll (removed/empty/non-numeric/different = changed => fail); after the window the final pathname, the LATEST main-document response status, and the raw lesson are rechecked (must still match the initial raw lesson). A screenshot is captured via `shot('t12-resume-playback')`. If no video course is enrolled, records a passing "not applicable" result. No play/seek clicks, no submits, no data changes — strictly read-only.
- T12 / GitHub issue #123 mocked YouTube playback (staging only, runs ONCE per QA run in the first signed-in session): exercises the REAL app code path for YouTubePlayer save/restore/resume, the real `POST /api/progress-position`, the server, and the real page reload with the server-rendered start position — WITHOUT ever reaching YouTube (YouTube bot verification blocks server playback). **Real YouTube playback is not tested from the server (YouTube bot verification); this case verifies our save/restore code with a QA-only mock.** On prod records a single N/A pass (`T12/#123 mocked YouTube playback: staging only (not run on prod)`). Implementation lives ONLY in the QA runner (`post-deploy-qa.cjs`); no app code is modified. The case is structured as a single async function `runMockPlaybackCase({ctx, scope, baseUrl, outDir, tag, videoId, lesson, target})` defined inside `main()` as a closure (so it accesses `record`, `attachErrorCollectors`, `note`, `outDir` directly), with its own try/catch/finally that guarantees EXACTLY ONE `record()` for the case (success, failure, exception, N/A on prod, N/A on no video course/lesson, N/A on S0>43000). No early-return from `main()` anywhere. A NEW page is opened in the same logged-in browser context (so the context-level network guard applies to it and `attachErrorCollectors` counts its console errors). Before navigation, a self-contained mock of the YouTube IFrame API is installed via `page.addInitScript(...)` so `window.YT.Player` exists when the app's `loadYouTubeApi` runs (it returns `window.YT` immediately if `window.YT?.Player`). Page-level routes fulfill locally: `**://www.youtube.com/iframe_api` returns a tiny JS stub; `**://www.youtube-nocookie.com/embed/**` and `**://www.youtube.com/embed/**` return a blank HTML document. The mock implements exactly the methods the app calls (`getCurrentTime`, `getDuration`, `getIframe`, `seekTo`, `destroy`, `playVideo`, `pauseVideo`, `getPlayerState`) with real-speed time while PLAYING, fixed duration 86400 so the tail rule never fires, and pause uses `save(true)` bypassing the 10-second throttle. A control surface `window.__ytMockControl` exposes `time()`, `state()`, `play()`, `pause()`, `seekTo()`, `iframeSrc()` for the test to drive the mock like a learner.
- **Write safety (guard Set + withWrites helper):** the mock page is NOT in the allowed-POST Set during discovery of S0, the play phase, the reload verification, and the final verification (so those can never write; blocked aborts are expected and counted). A helper `withWrites(page, fn)` adds the page to the allowed Set, awaits `fn()`, and ALWAYS removes it in `finally`. It is used ONLY around (1) the actual `pause()` call for the pause save and (2) the actual restore seek+pause. Inside `withWrites`, the pause save uses `page.waitForResponse(predicate, {timeout: 8000})` to await the POST response; the restore seek+pause does NOT await a response inside `withWrites` — instead, after the evaluate, it correlates by finding the request whose `positionSeconds === S0` and awaits THAT request's own response with a bounded timeout. Before ANY navigation away from a page where the mock was playing, the code either calls `__ytMockControl.pause()` with writes DISABLED (so the pagehide/visibility flush cannot save) or simply navigates with writes disabled — it is impossible for a navigation flush to write.
- **Pause causality:** records the number of captured progress-position requests before `pause()`; requires at least one NEW request after `pause()` whose `positionSeconds` P >= S0 + 4, takes the last new one, pairs it with its own response via `response.request()`, requires status 200. `savedChanged` is set as soon as the pause POST was ATTEMPTED with writes enabled (not only when postOk), so restore runs even if the response was late/missed.
- **Restore robustness:** if `savedChanged` the restore step runs in the main try block (Phase 5), not in `finally` — it uses `withWrites`, seeks to S0 and pauses in ONE synchronous evaluate to freeze time at S0, then correlates by finding the request whose `positionSeconds === S0` and awaits THAT request's own response with a bounded timeout (not a generic waitForResponse). Requires response status 200 and `positionSeconds === S0`; a failed restore FAILS the single record. The `finally` block only does best-effort cleanup if `finalVerificationOk` is false (uses a fresh page if needed, navigates with writes disabled, ALWAYS sets up request/response collectors on the restore page whether fresh or reused, then uses `withWrites` only for the seek+pause). The cleanup restore correlates by `positionSeconds === S0` and awaits the matched request's own response. After a response arrives, it reads the JSON body with a separate **3000 ms timeout**, clearing the timer on completion or failure; a stalled body cannot hang this read. A rejected/non-200 POST (e.g. 403), JSON parse failure, or JSON timeout still proceeds to a fresh load with writes disabled and reads iframe `start`; it does not throw before that verification. Cleanup requires status 200, successful JSON parsing (no body-shape validation), and fresh-load `start === S0`. Any failure sets the case result to FAILED with a loud detail `RESTORE FAILED: ...`; when the fresh-load read succeeds, this includes the POST status, JSON outcome, and observed numeric start (no raw response body or iframe URL), even if start equals S0. If fresh-load navigation/activation/read fails, the failure includes the known POST/JSON outcome but cannot report an observed start. If the original page is dead, a fresh mock page is opened (reusing the mock install helper); if even that fails, records FAILED with `RESTORE NOT POSSIBLE`. S0 === 0 runs the FULL flow including restore (the app CAN restore 0 through its save path after valid advancement). S0 > 43000 -> N/A pass 'saved position too close to the 12h limit for a play-and-save test'.
- **Auto-advance monitoring:** the polling function and listeners catch ALL errors internally (including `locator.count()`); comparison starts only AFTER the first navigation to the baseUrl origin has committed (ignores `about:blank` and cross-origin); the initial lesson param is stored after the first successful load and compared afterwards. The interval/listener removed in `finally`; no unhandled rejections.
- Network guard: allows GET/HEAD/OPTIONS; allows POST only to `/auth/test-login`, `/login/test`, `/api/users/login`; aborts all other requests including `POST /api/progress-action` and survey submits. Service workers are blocked on every context so `context.route` cannot be bypassed. EXCEPTION for the T12/#123 mocked playback case on staging only: a **per-page Set** `allowedProgressPositionPages` (default empty) checked by the guard for `method === 'POST' && pathname === '/api/progress-position' && request.url().origin === baseUrl.origin && allowedProgressPositionPages.has(request.frame().page())`. The mock case registers its page ONLY inside `withWrites` (immediately before pause/restore seek+pause) and ALWAYS unregisters in `withWrites`'s `finally`. `ALLOWED_POST_PATHS` is not modified. The "No writes/submits" rule applies to all other cases; this case intentionally writes progress-position to verify the save/restore cycle.
- Q2B focus rings (`MODE=focus-rings`, `Q2_ONLY=focus-rings`): staging/localhost only (exact staging origin or HTTP loopback, never prod or wildcard onrender.com); checks the inactive video play ring over the computed course art and ALL landing `#details` registration/share/copy controls via real keyboard Tab focus at widths 390 and 1280 in light and dark contexts (explicit `tdspace-preview-theme` persistence init), measuring the actual ring color against canvas-sampled gradient/translucent-ripple colors (plus exact computed stops) with WCAG >= 3:1 and saving the unrounded ratio, ring/gradient/samples, outline offset, `:focus-visible`, theme/width/target and share-ring neighbor geometry as raw JSON in the report; a video card labelled `קורס וידאו` with a plain `/learn/<digits>` link is accepted alongside `?lesson=` links, with numeric ids, same-origin and forbidden courses checked before GET; forbidden lesson paths and foreign origins are blocked per context before any GET, no play/progress/submit beyond login, missing pages/controls FAIL, screenshots written under `OUT_DIR` and named with theme+width. Isolated matching mode runs ONLY this case, closes browser/contexts in `finally`, writes outputs and sets the exit code before returning.
- Screenshots: the global `screenshot(page, filePath)` helper has NO timeout (uses Playwright default). The mock case uses a local `localScreenshot(page, filePath, timeoutMs = 15000)` helper with its own explicit timeout. All screenshots pass the STRING path into `record({shot})`. Never pass a Buffer.
- Text checks read visible rendered text (`document.body.innerText`) only; a match solely in raw HTML/scripts/hidden markup does not count. Reports are redacted (including results, blocked requests, problems and logs); `HC_PING_URL` is redacted alongside the password and health token.
- **Single-record guarantee:** the T12/#123 mocked playback case emits exactly one record on every non-fatal runner path (a fatal runner error aborts the whole run with exit 1 and the existing qa-error output; no separate mock record is produced for fatal crashes).

## Install on VPS

This repo's `ops/qa` directory is a partial source, not a complete standalone package. It contains only the runner (`post-deploy-qa.cjs`), its Q2 helper modules (`q2-*.cjs`, installed by the wildcard command below), this README, and the offline cleanup harness (`post-deploy-qa-cleanup.test.cjs`). It does not include `package.json`, a lockfile, or the `post-deploy-qa` wrapper.

**After merge, installing this updated runner + README into the existing `/srv/ops/qa` is REQUIRED (Kody). This task does not touch the installed VPS copy.** The old runner used `selectOption` on the removed native `<select aria-label="ערכת צבעים">`; it is not compatible with the current accessible 3-button radiogroup UI and must be replaced by this runner.

Update the existing VPS package at `/srv/ops/qa`, which already contains `package.json`, the wrapper, `node_modules`, and browsers. First back up that package, then copy only the updated runner, its Q2 helper modules and the README into it. With this repository available on the VPS, run from the repository root:

```bash
cp -a /srv/ops/qa "/srv/ops/qa.backup-$(date +%Y%m%dT%H%M%S)"
cp ops/qa/post-deploy-qa.cjs ops/qa/q2-*.cjs ops/qa/README.md /srv/ops/qa/
```

These commands update the existing installation; they do not bootstrap a new one. Keep its package metadata, wrapper, and installed dependencies/browsers. Dependency versions are managed by the installed VPS package; this repo path supplies no dependency pin or installable package manifest. The Q2 helper modules are plain CommonJS files (no new packages); `q2-menu-focus.cjs` implements the `MODE=menu-focus` case and is required by the runner at startup.

Playwright is isolated under `/srv/ops/qa` (`node_modules` + `browsers`). `PLAYWRIGHT_BROWSERS_PATH` defaults to `/srv/ops/qa/browsers` but can be overridden.

After merge, also install the icon-only theme helper alongside the runner and README with `cp ops/qa/theme-icon-only.cjs /srv/ops/qa/`; it checks all three modes, Hebrew names, empty text, 44px targets, and reload persistence.

## Secrets

Store secrets in `/srv/ops/secrets/portal-qa.env` (root, `0600`). Never print or commit secrets.

Expected variables:

```bash
PROD_BASE_URL=https://gameofcreation.tech
PROD_TEST_USER_EMAIL=...
PROD_TEST_USER_PASSWORD=...
PROD_HEALTH_TOKEN=...
STAGING_BASE_URL=https://course-hub-private-preview.onrender.com
STAGING_TEST_USER_EMAIL=...
STAGING_TEST_USER_PASSWORD=...
STAGING_HEALTH_TOKEN=...
# Optional watchdog hook (KOD-46 later):
# HC_PING_URL=https://hc-ping.com/<uuid>
```

The wrapper sources `QA_ENV_FILE` instead if set (for testing). It does not use `set -x` and does not echo secret values.

## Invoke

```bash
/srv/ops/qa/post-deploy-qa prod
/srv/ops/qa/post-deploy-qa staging
Q2_ONLY=menu-focus /srv/ops/qa/post-deploy-qa staging   # isolated Q2-C case only
```

`Q2_ONLY=menu-focus` is staging-only (the exact staging origin or an http loopback); a different `Q2_ONLY` value is owned by another Q2 PR and this case is skipped entirely. Isolated mode closes the browser, writes `qa-report.json`/`qa-log.txt` and exits with the case result before any existing check runs.

Over SSH:

```bash
ssh -o BatchMode=yes root@187.7.73.77 '/srv/ops/qa/post-deploy-qa prod'
ssh -o BatchMode=yes root@187.7.73.77 '/srv/ops/qa/post-deploy-qa staging'
```

## Results

Runs are written to `/srv/ops/qa/runs/<timestamp>/` (Asia/Jerusalem timestamp, e.g. `20261201T112530+0200`). If `/srv/ops/qa/runs` is not writable, falls back to `./runs/<timestamp>` under the QA root.

Each run contains:

- PNG screenshots
- `qa-report.json` (results, blocked requests, problems, log; no secrets)
- `qa-log.txt` (human-readable; no secrets)
- `qa-error.txt` only on script crash

Exit codes: `0` all checks passed, `2` check failures, `1` crash.

## Healthchecks hook

If `HC_PING_URL` is set in the env file, the wrapper pings it on success or `${HC_PING_URL}/fail` on failure. Curl's stdout and stderr are both discarded, so the URL is never printed on success or failure; only `healthchecks ping: ok|failed|skipped` is logged. A ping failure does not change the QA exit code, which comes only from the node script.

## Q3 / account-name — standalone disposable-local E2E (append)

`ops/qa/q3-account-name.cjs` is a NEW standalone module. It is NOT required by `post-deploy-qa.cjs`; the default post-deploy runner and all existing QA modules are unchanged. It must be installed separately by the parent into `/srv/ops/qa` (`cp ops/qa/q3-account-name.cjs /srv/ops/qa/`) and invoked directly. It is the only QA case that intentionally writes learner data.

### Safety contract

- Requires `Q3_ONLY=account-name`, `Q3_DISPOSABLE_LOCAL=1`, and an `http` loopback `BASE_URL` (`localhost` or `127.0.0.1`, normalized to `localhost` because the built Next server normalizes request URLs). Any other origin — staging, prod, HTTPS, remote — aborts before the browser launches. This case NEVER runs against staging/prod.
- Own headless Chromium instance (no `connectOverCDP`, no Chrome ports 9222/9223). Playwright is loaded from the installed `/srv/ops/qa/node_modules` (`NODE_PATH` may be set); `PLAYWRIGHT_BROWSERS_PATH` defaults to `/srv/ops/qa/browsers`. Service workers are blocked.
- Per-context network guard: same-origin GET/HEAD/OPTIONS only; POST permitted only to `/auth/test-login` and `/account/name`; all remote calls and all other mutations are aborted and recorded by method+path only.
- No email/password is printed or written to the report; screenshots mask the email value locator (`[data-testid="account-email-value"]`). Only synthetic Hebrew/Latin names are written.
- The exact original stored name is read from the prefilled input, a no-op preflight write through the same endpoint proves it can be restored, and the original value is restored in `finally` on every path where it was read — even on failure — then verified on reload. A restore failure fails the run.

### Invoke (parent only, disposable local stack)

```bash
Q3_ONLY=account-name Q3_DISPOSABLE_LOCAL=1 \
BASE_URL=http://localhost:8963 \
OUT_DIR=/srv/ops/qa/runs/q3-account-name \
Q3_TEST_EMAIL='<disposable test learner>' Q3_TEST_PASSWORD='<disposable password>' \
NODE_PATH=/srv/ops/qa/node_modules \
node /srv/ops/qa/q3-account-name.cjs
```

`OUT_DIR` receives screenshots (`q3-account-name-<step>-<light|dark>-<390|1280>.png`) and `q3-account-name-report.json` with one record per step, viewport and theme plus blocked-request metadata. Exit codes: `0` all steps passed, `2` any step/restore failed or a precondition was missing. A non-matching `Q3_ONLY` writes a skipped report and makes no requests.

### Results

Not run in the implementation sandbox (code-only; no browser, no local stack, no credentials). The parent owns installation, the real disposable-local browser run, before/after screenshots at 390/1280 in light/dark, and independent review.

Q3 browser redirect regression (no app or credentials needed):

```bash
NODE_PATH=/srv/ops/qa/node_modules node ops/qa/q3-account-name-guard.test.cjs
```

This launches its own installed Playwright browser and two temporary loopback HTTP servers. It checks real browser GET and UI name POST 302/307 redirects to a forbidden path and another origin, requiring zero destination requests. Browser routing fetches with `maxRedirects: 0`, aborts all redirect responses before delivery, and fulfills only non-redirect responses. The reopened name editor is also checked against the persisted server value in the Q3 E2E run.

### Q3 / account-name — round 2 standalone safety notes (append)

Round 2 of the standalone module keeps the same invocation and safety contract and adds:

- All `APIRequestContext` and Node `fetch` calls go through one URL/method allowlist (`assertApiAllowed`) before any request. `maxRedirects: 0` (Playwright) and `redirect: 'manual'` (fetch) plus a bounded timeout mean even a local 302/307 to a foreign origin or an unlisted mutation path is never followed; credentials are only ever sent to the disposable loopback origin. The browser `context.route` guard and service-worker blocking remain in place.
- `postName` wraps a string name as `{ name }` centrally (preflight, save, invalid-name and restore), while the body-injection negative still sends an object with the extra field. The stored name is restored through the same helper in `finally` and verified on reload, including on the injected failure path.
- `Q3_INJECT_POST_SAVE_FAILURE=1` is accepted **only** together with `Q3_DISPOSABLE_LOCAL=1`; it fails the run after a successful save so the parent can prove that restoration and verification still run and that the run exits nonzero. `OUT_DIR` is created before the report is written, even for precondition failures.
- Screenshots are full-page for account view/edit/error/saved and mask every email locator (including `[dir="ltr"]` elements containing `@`); mobile drawer and desktop menu screenshots are taken in both the immediately-saved and post-reload states after animations settle. Focus-after-save is asserted before any menu/drawer interaction.
- Helpers are exported behind `require.main === module` so `tests/q3-account-name-qa.test.mjs` can verify preconditions, cookie options, redirect settings, body shapes and restore-after-injection offline without launching a browser.

Round-2 results: offline unit tests are authored but were not run in the implementation sandbox (Node 22 without TypeScript support); the parent owns the real disposable-local run, screenshots, CI and review.
