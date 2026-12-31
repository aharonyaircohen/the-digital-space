# portal-post-deploy-qa

Fixed, model-free post-deploy QA for the portal. This package replaces model-based Hermes KOD-43 for routine post-deploy QA.

## What it checks

- Q2-A (`Q2_ONLY=lesson-names`): staging-only, read-only lesson-name checks at 390/1280 in light/dark. Keyboard-open the mobile lesson drawer; compare every visible row's whole DOM label with its browser-computed accessible name, including number/current/status/duration and retained completion information. No lesson choice, playback, progress write or submit beyond test login; isolated mode runs only this case.
- Signed-out: `/api/health` is 200; `/api/health/deep` without token is refused (401 when configured); `/api/health/deep` with `Authorization: Bearer <HEALTH_TOKEN>` succeeds (prod: 200 + JSON status ok; staging: 200, or 503 only when JSON `status` is `degraded` because staging has no outbox cron; an absent `lastRun` alone does not pass).
- Key pages load successfully and are screenshotted: `/`, `/courses/masa-banishima`, `/login`. For `/`, a signed-out 307 to `/learn` followed by a redirect to `/login` is expected: a final `/login` or `/auth` path with a successful load (final HTTP 200) counts as OK. If `/` ever stays on a marketing landing instead (200 on `/` or `/courses/masa-banishima`), that is also OK.
- Landing/consent text split: on the main marketing page `/courses/masa-banishima` require the footer `עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי` (trailing period optional); the long safety notice is not required there and its absence does not fail that page. On the consent step `/courses/masa-banishima/consent` require BOTH the exact safety notice `הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.` and the footer. The consent page is checked with GET only: no form fill or submit, and `POST /courses/masa-banishima/consent/submit` remains blocked. Both pages are screenshotted.
- Q2-C (`MODE=menu-focus`, `Q2_ONLY=menu-focus`): read-only, staging-only keyboard focus check of the marketing landing nav panel — 390px light/dark (Enter/Space open, Tab and Shift+Tab traversal, focus leaving the panel closes it without stealing focus, Escape and trigger keyboard close return focus) and 1280px light/dark (panel hidden, no overlay, no body scroll lock); screenshots named by theme and width; no login, no writes, no mocked playback. Isolated mode runs this case alone before every existing step and exits with its result.
- Q2 theme-toggle (`MODE=theme-toggle`, `Q2_ONLY=theme-toggle`): signed-out, read-only acceptance check of the shared learner theme radiogroup (`ops/qa/q2-theme-toggle.cjs`) at 390x844 and 1280x800 — OS light/dark defaults with no persistence, live OS tracking, explicit opposite-OS choices surviving landing→login navigation and reload, cookie-vs-quoted-legacy migration, explicit-system tracking, continuous first-paint sampling (every animation frame from the first frame through confirmed hydration, plus DOMContentLoaded and a final hydrated sample, every frame evaluated on EVERY claimed normal document — fresh default, explicit-choice landing navigation, login return, main reload, and both legacy initial and reload documents, each with its own paint store and no reseeding of the persisted choice — plus a Next-JS-blocked paint context that explicitly waits for frame evidence) at both widths/schemes; continuous paint capture is capped at 1200 frames plus one reserved final sample, capture exhaustion marks evidence truncated and fails closed even when the final theme is correct, the final endpoint is still recorded and checked at the cap, the normal run requires the `hydrated` endpoint and the blocked-JS context requires its `final` endpoint, and real keyboard Tab/Shift+Tab re-entry, RTL arrows/Home/End, and Enter/Space activation with visible-focus and ring-contrast measurement. Canonical Hebrew names/state and snapshot rules are reused from `theme-icon-only.cjs`. No login, form fill/submit, writes, playback, or external requests (per-context route allows same-origin GET/HEAD/OPTIONS only and blocks `/learn/17530`, `/learn/17532`, `/learn/2`); prod and non-staging/non-loopback origins are refused before any context. Runs in the normal staging flow too (staging-only skip record on prod). Isolated mode closes the browser, writes outputs and exits before lesson-names/signed-out/signed-in cases. Screenshots are named `q2t-<width>-<theme/state>.png` under `OUT_DIR` and are persisted only as validated masked bytes from `captureMaskedScreenshot` (`visual-baseline-masking.cjs`, which must be present alongside the installed runner); a masking failure fails the case and writes no screenshot. Reports carry only fixed names, enum states, widths, counts, booleans and geometry/contrast numbers. Offline mocks: `node --test ops/qa/q2-theme-toggle.test.cjs` (also exercised by `tests/theme-qa-runner-contract.test.mjs` under `npm run test:unit`).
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
- Network guard: allows GET/HEAD/OPTIONS and learner-login POSTs to `/auth/test-login`, `/login/test`, `/api/users/login`. The visual-baseline admin contexts additionally allow exact same-origin `POST /admin/api/users/login` on staging/loopback only; learner and signed-out contexts refuse that endpoint. It aborts other requests including `POST /api/progress-action` and survey submits. Service workers are blocked on every context so `context.route` cannot be bypassed. EXCEPTION for the T12/#123 mocked playback case on staging only: a **per-page Set** `allowedProgressPositionPages` (default empty) checked by the guard for `method === 'POST' && pathname === '/api/progress-position' && request.url().origin === baseUrl.origin && allowedProgressPositionPages.has(request.frame().page())`. The mock case registers its page ONLY inside `withWrites` (immediately before pause/restore seek+pause) and ALWAYS unregisters in `withWrites`'s `finally`. `ALLOWED_POST_PATHS` is not modified. The "No writes/submits" rule applies to all other cases; this case intentionally writes progress-position to verify the save/restore cycle.
- Q2B focus rings (`MODE=focus-rings`, `Q2_ONLY=focus-rings`): staging/localhost only (exact staging origin or HTTP loopback, never prod or wildcard onrender.com); checks the inactive video play ring over the computed course art and ALL landing `#details` registration/share/copy controls via real keyboard Tab focus at widths 390 and 1280 in light and dark contexts (explicit `tdspace-preview-theme` persistence init), measuring the actual ring color against canvas-sampled gradient/translucent-ripple colors (plus exact computed stops) with WCAG >= 3:1 and saving the unrounded ratio, ring/gradient/samples, outline offset, `:focus-visible`, theme/width/target and share-ring neighbor geometry as raw JSON in the report; a video card labelled `קורס וידאו` with a plain `/learn/<digits>` link is accepted alongside `?lesson=` links, with numeric ids, same-origin and forbidden courses checked before GET; forbidden lesson paths and foreign origins are blocked per context before any GET, no play/progress/submit beyond login, missing pages/controls FAIL, screenshots written under `OUT_DIR` and named with theme+width. Isolated matching mode runs ONLY this case, closes browser/contexts in `finally`, writes outputs and sets the exit code before returning.
- Screenshots: the global `screenshot(page, filePath)` helper has NO timeout (uses Playwright default). The mock case uses a local `localScreenshot(page, filePath, timeoutMs = 15000)` helper with its own explicit timeout. All screenshots pass the STRING path into `record({shot})`. Never pass a Buffer.
- Text checks read visible rendered text (`document.body.innerText`) only; a match solely in raw HTML/scripts/hidden markup does not count. Reports are redacted (including results, blocked requests, problems and logs); `HC_PING_URL` is redacted alongside the password and health token.
- **Single-record guarantee:** the T12/#123 mocked playback case emits exactly one record on every non-fatal runner path (a fatal runner error aborts the whole run with exit 1 and the existing qa-error output; no separate mock record is produced for fatal crashes).

## Install on VPS

This repo's `ops/qa` directory is a partial source, not a complete standalone package. It contains only the runner (`post-deploy-qa.cjs`), its Q2 helper modules (`q2-*.cjs`, installed by the wildcard command below), this README, and the offline cleanup harness (`post-deploy-qa-cleanup.test.cjs`). It does not include `package.json` or a lockfile. It now includes the canonical `post-deploy-qa` wrapper and the shared text sanitizer. The complete rollout closure below supersedes the older partial install instructions in this document. QA sources are versioned here in Git; do not snapshot the installed QA tree.

**After merge, installing this updated runner + README into the existing `/srv/ops/qa` is REQUIRED (Kody). This task does not touch the installed VPS copy.** The old runner used `selectOption` on the removed native `<select aria-label="ערכת צבעים">`; it is not compatible with the current accessible 3-button radiogroup UI and must be replaced by this runner.

Update the existing VPS package at `/srv/ops/qa`, which already contains `package.json`, the wrapper, `node_modules`, and browsers. Copy only the updated runner, its Q2 helper modules and the README into it; never copy the whole installed QA tree. Follow the install and rollback records policy below for every rollout. With this repository available on the VPS, run from the repository root:

```bash
cp ops/qa/post-deploy-qa.cjs ops/qa/q2-*.cjs ops/qa/README.md /srv/ops/qa/
```

These commands update the existing installation; they do not bootstrap a new one. Keep its package metadata and installed dependencies/browsers; replace the wrapper with the repository-owned canonical equivalent as part of the complete rollout below. Dependency versions are managed by the installed VPS package; this repo path supplies no dependency pin or installable package manifest. The Q2 helper modules are plain CommonJS files (no new packages); `q2-menu-focus.cjs` implements the `MODE=menu-focus` case and is required by the runner at startup.

### Install and rollback records

No copy of the installed QA tree is kept, including directory snapshots. Before each manual rollout, record the **previous deployed Git SHA** and the SHA-256 hashes of the installed files being replaced in the job evidence. Confirm that the versioned files at that previous SHA match the recorded installed hashes before replacing them; if they do not, stop and resolve their source provenance. The new reviewed target SHA is not the rollback SHA.

For rollback, retrieve the affected versioned files from the recorded previous SHA, copy only those files into the existing `/srv/ops/qa` installation, and verify them against the recorded hashes. Preserve installed package/lock metadata, dependencies, browsers, fixtures and historical baselines. Apply the prescribed rollout locks and hash verification to installation and rollback alike. These are manual operator steps, not an automated installer.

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
MODE=theme-toggle Q2_ONLY=theme-toggle /srv/ops/qa/post-deploy-qa staging   # isolated theme-toggle case only
```

`Q2_ONLY=menu-focus` is staging-only (the exact staging origin or an http loopback); a different `Q2_ONLY` value is owned by another Q2 PR and this case is skipped entirely. Isolated mode closes the browser, writes `qa-report.json`/`qa-log.txt` and exits with the case result before any existing check runs.

`MODE=theme-toggle Q2_ONLY=theme-toggle` is likewise staging-only (the exact staging origin or an http loopback), signed-out and read-only; a different `Q2_ONLY`/`MODE` value skips this case entirely, and a normal run includes it only on staging (a staging-only record on prod). Install with the runner: `cp ops/qa/post-deploy-qa.cjs ops/qa/q2-theme-toggle.cjs ops/qa/visual-baseline-masking.cjs ops/qa/README.md /srv/ops/qa/` (the `q2-*.cjs` wildcard install above covers the helper too; `visual-baseline-masking.cjs` is the shared screenshot-masking dependency).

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

## CHI-9 step 1 — visual baseline (isolated, staging only)

Writer: **opencode/hy4-flash-free** (initial). Corrective hardening/fix: **opencode/iceman-free** (not a clean claim; staging capture evidence is produced by the orchestrator run). Reviewer: **Codex**, an independent fresh session with no history.

This is a **visual baseline only**: it captures screens and writes evidence. It does not fix, change or grade app design. The orchestrator copies the generated baseline artifacts into this repo at `ops/qa/baselines/chi-9/manifest.json` and `ops/qa/baselines/chi-9/baseline/*.png`; paths in the manifest are relative to that artifact root. The full-page VPS set is retained at `/srv/ops/qa/baselines/chi-9/` (root manifest and `baseline/` PNGs). Repo PNGs cover the complete available matrix (total <= 5 MB); viewport fallback is used only if needed and the manifest records `screenshotKind`, while the full-page VPS set is retained.

Full invocation on the VPS (the wrapper supplies the secrets from its env file):

```bash
# The orchestrator obtains the staging commit via Render GET and passes the
# full 40-hex SHA. The QA module itself never queries Render or any health endpoint.
STAGING_COMMIT_SHA=d7ebe15a2b5d00ddaa25149117e9d9cc6232f402 \
EXPECTED_LEARNER_ID=6 MODE=visual-baseline Q2_ONLY=visual-baseline \
/srv/ops/qa/post-deploy-qa staging
```

Either `MODE=visual-baseline` or `Q2_ONLY=visual-baseline` requests isolated mode. `EXPECTED_LEARNER_ID=6` is mandatory for this re-baseline entry point and is strictly parsed as a canonical positive decimal integer; an absent or malformed value refuses before the browser is launched, so no context, login or navigation occurs. On the exact staging origin, a valid `STAGING_COMMIT_SHA` (full 40 hex) is required **before any browser context or navigation**; a missing or short value stops the case with `commitShaSource=missing-required` or `invalid`. An HTTP `localhost`/`127.0.0.1`/`[::1]` origin may remain unknown (`commitShaSource=local-unknown`). The known SHA is written at the manifest root and on every capture; `commitShaRequired` and `commitShaOk` state the gate result. There is no health fallback (`/api/health` publishes only `status`, never a SHA).

When running from a fresh clone instead of the installed wrapper, use the installed QA root and Playwright assets (no new dependencies; Playwright is supplied by `/srv/ops/qa`):

```bash
QA_ROOT=/srv/ops/qa NODE_PATH=/srv/ops/qa/node_modules \
PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
MODE=visual-baseline Q2_ONLY=visual-baseline EXPECTED_LEARNER_ID=6 \
STAGING_COMMIT_SHA=<full-40-hex-sha> \
TARGET=staging BASE_URL=https://course-hub-private-preview.onrender.com \
OUT_DIR=/srv/ops/qa/runs/<timestamp> \
node /srv/ops/qa/post-deploy-qa.cjs staging
```

`BASELINE_VIEWPORT_ONLY=1` captures the viewport instead of the default full page; each record states `screenshotKind` explicitly.

Safety and refusal: `TARGET` must be `staging`; `BASE_URL` must be exactly `https://course-hub-private-preview.onrender.com` or an HTTP `localhost`/`127.0.0.1`/`[::1]` origin (no credentials, path, query or hash). Prod, wildcard onrender hosts and deceptive lookalikes are refused before any context or navigation. The runner's shared guard is reused with the exact admin-scope login exception; an additional per-context route is installed last and enforces the exact origin, GET/HEAD/OPTIONS, learner-login POSTs only to `/auth/test-login`, `/login/test` or `/api/users/login`, and `POST /admin/api/users/login` only in isolated `visual-baseline:admin:` contexts, blocking `/learn/17530` and `/learn/17532` before any GET. Path segments are decoded exactly once before policy checks and redaction; ambiguous encodings (encoded or raw slash/backslash, malformed or nested escaping, path delimiters) are refused, so encoded forbidden course ids cannot be smuggled through. It uses `route.fetch({ maxRedirects: 0 })` and forwards actual browser request headers (including `Cookie`) in memory via `request.allHeaders()` only; headers/cookies/request bodies are never serialized or logged. It fulfills only non-redirect responses itself. **Every browser 3xx response is refused** — GET or login POST alike, including subresources: the `Location` is never forwarded or rewritten and the request is aborted with a generic `redirect-not-forwarded` reason, so Playwright cannot continue an unchecked later hop or replay a POST. The refusal note is structured and safe: redacted source path, status, redacted destination path, and `allowedDestination` boolean only (no full URL/origin/header/raw Location). The isolated baseline browser context is created only after `baseOrigin` validation and sends the public `Origin: <baseOrigin>` extra HTTP header (context-scoped only; never shared runner/default/guard). Expected document GET redirect chains are already resolved manually before navigation by `requestWithSafeRedirects(maxRedirects:0)` (read-only `APIRequestContext` GETs, at most five hops, origin/credentials/forbidden-id validated at every hop on the canonicalized path, with the same `Origin` header sent per GET after validation; no redirects followed automatically); `page.goto` is called only with the validated final URL. This same safe GET helper is used for document preflights and `/api/users/me` identity establishment; header values are never logged. An unexpected or racing browser redirect fails safely instead of being followed. The learner login form posts JSON to `/api/users/login` (or `/auth/test-login`) and receives 200, so no capture needs a redirected login response. Learner login fills and submits only the form containing the password input, never the first page-wide submit (the Google form renders first when configured). For learner login, because `route.fetch()` uses Playwright's API context, the success response's `Set-Cookie` is copied into the browser cookie jar explicitly by the per-context guard; no other response and no redirected write can add cookies. Learner login waits explicitly for the POST response (2xx), reads the login JSON in memory only for boolean identity checks (`user.email` matches the configured test email, `user.role === 'learner'`, and `user.id === 2` when available on exact staging; localhost/disposable local does not require the staging id constraint), and if login JSON is missing identity it may establish the same test identity via an approved same-origin `GET /api/users/me` through the safe GET resolver (validated before GET, `maxRedirects: 0`). It requires an actual browser `payload-token` cookie (non-empty, boolean only) and correct test identity/learner before capturing any signed-in screen on exact staging origin. It then explicitly invokes `navigateSafely('/learn')` and requires an actual HTTP 200 response with exact final path `/learn` (a 3xx is never counted as authenticated). It does not wait 90s for the app's automatic `/learn` navigation; if the app's automatic navigation caused a known guard-refused redirect transient, only that typed transient is recovered by one fresh safe navigation, while unknown errors fail. Each learner context emits a structured note and a `loginDiagnostics` object with typed `stage`, login POST `postCount`/`postStatus`, cookie presence as a boolean only, redacted final path/final status, and identity booleans/source only; no raw error, credential, cookie content, response JSON, name, email or id value is logged. Service workers are blocked. Authentication uses the learner test-login form or the isolated admin login POST described below. Captures perform no playback, play/resume click, progress write, survey submit, other form fill, role change or deletion. No redirect reaches prod. The module counts its own guard aborts (`guardBlocked` per capture, `manifest.guard.ownBlocked`, `guardOwn=` in each record and a summary note); the runner's shared `blocked[]` counter is a separate counter and is not modified by this module.

Matrix: 12 pages × 2 widths × 2 themes = 48 mandatory cells. 390x844 and 1280x800, light and dark, for each page found in `app/**/page.tsx`. Signed out: `/`, `/login`, `/courses/masa-banishima`, `/courses/masa-banishima/consent` (GET only), `/courses/masa-banishima/screening`. Signed in: `/learn`, the discovered video course `/learn/{id}` and its discovered `?lesson={id}` rewrite (T12/card picker with forbidden ids excluded before GET), `/account`, `/purchase/thanks`, the actual `/admin` denial/login outcome. Signed-out auth redirects and documented conditional redirects are captured as the real screen with an explicit gap detail; they are not fabricated passes. An unavailable preview/course, a missing video course or lesson, or an unmatched screen is a failing, explicit gap. The admin dashboard is four mandatory `admin-dashboard` cells at `/admin`, in a separate authenticated QA-admin context. The existing learner `signed-in-admin-access` denial/login cells stay in the matrix. Missing credentials fail all four dashboard cells explicitly; there is no admin N/A gap. Three synthetic routes are intentionally excluded on current hosted staging: `/courses/dmama-haya` requires local development with an explicit local flag and loopback host; `/learn/preview` and `/learn/preview/dmama-haya` require the older tdspace demo service/host through `requirePrivatePreview`. This is a QA inventory correction, with no demonstrated app bug or gate change. The alternate preview lesson step shares that exclusion. Source/history evidence is in [ROUTE-EXCLUSIONS.md](baselines/chi-9/ROUTE-EXCLUSIONS.md). Historical 56-cell references remain unchanged. Every other discovered route is in the manifest's `exclusions` with a reason (duplicate login entry, conditional screening-stop redirect, post-registration welcome, dynamic course-specific interest form, date-gated survey, generic text lesson page, alternate preview step). No arbitrary unrendered page is declared a passing N/A.

Admin setup: `visual-baseline-admin.cjs` opens only `/srv/ops/secrets/portal-staging-admin-qa.env` (root, 0600, regular file, no symlink, single link) after the staging target/origin and commit gates. It reads `STAGING_ADMIN_QA_EMAIL` / `STAGING_ADMIN_QA_PASSWORD` in memory without modifying `process.env` or `portal-qa.env`. There is no alternate file or environment credential override. An absent/unreadable file yields `admin-credentials-unavailable`, absent variables yield `admin-credentials-missing`, and unsafe metadata yields `admin-credentials-file-unsafe`; each is a failing reason on all four cells. Admin requests are restricted to the exact staging HTTPS origin or HTTP loopback. Login uses only same-origin `POST /admin/api/users/login`, guarded against redirects; all other writes stay blocked. `/admin/api/users/me` must verify a matching enabled synthetic admin. Dashboard captures require HTTP 2xx, exact `/admin` and Payload's `.dashboard` root; a login/denial screen fails. No data-changing controls are clicked. Names/emails from that identity stay only in memory for the shared masks and never enter reports. No raw login response, token, cookie, credential, name, or email is logged.

The checked-in `baselines/chi-9/manifest.json` retains its 56 historical capture records and references. `pendingCaptures` declares the four new dashboard cells with no screenshot or passing result; the old admin N/A is replaced by four failing baseline-pending entries until the post-merge staging baseline is collected. Runtime manifests describe the current 48-cell matrix. This inventory update does not relabel old captures as new evidence.

Pass rules per capture: expected final route (redacted path), 2xx/3xx success (401/403 only for the documented admin screen), no 5xx, exact applied theme plus persisted `tdspace-preview-theme`/`tdspace-theme`, no horizontal overflow (`scrollWidth <= clientWidth` exactly, no +1 tolerance), opaque masking of rendered email text and editable values, plus successful name masking when a name is displayed, and `consoleErrorCount` only. Learner pages are verified by their `data-light`/`data-dark` attributes; the Payload admin layout is verified through its existing `data-theme` mechanism (`light`/`dark`, or `auto`/`system` resolved from the browser color scheme), and the capture records `themeMechanism` (`learner-attributes`, `payload-data-theme`, `payload-data-theme-auto`, `color-scheme`). The QA context seeds its own synthetic theme storage value; no app file is changed. Before any redaction, `validateResolvedRoute` checks the real resolved URL: a discovered course must equal the discovered id, a lesson capture must contain the discovered lesson (a course-only URL fails), forbidden ids and off-origin finals fail, and redaction can never collapse a wrong course/lesson into a green template. Every page uses `visual-baseline-masking.cjs`: public `.guide-note strong` markers, account value/input markers, mobile navigation names, disabled account menu labels, avatars, semantic Payload identity fields/greetings, exact authenticated identity display values, every rendered email text region, all inputs/textareas/editable values, and the existing semantic Hebrew name-label sibling are masked with fixed opaque black blocks by Playwright's live locators. The screenshot has no `path`: Playwright returns an already masked in-memory buffer, and only that buffer reaches the single file write. No tracing, video, failure screenshots or temporary image files are enabled in these isolated contexts. Geometry is validated before capture and required markers/counts checked again before persistence; unresolved/invalid regions fail closed with no image, preserving `personal-name-rendered` or `demo-viewer-name-mismatch` where applicable. Email classification remains exact in memory; every rendered email, including unexpected identities, requires a valid opaque live mask before capture. The same policy applies to all routes. Missing email regions refuse capture, and browser error messages never leave the helper. Injected test buffers are refused whenever a known/required name region exists. Every catch in the module, including context init, login setup and capture passes, reports typed, generic causes via `safeCaptureErrorReason` (`reference`, `timeout`, `type`, `navigation-refused`, `unresolved-login-form`, `login-setup`, …) and applies that typed failure to **all** affected capture records with a safe note only; no extra pass/setup record is emitted, so the current 48-cell matrix always produces exactly 48 records. Original failure reasons survive finalization, and unavailable and failed captures always carry an explicit failing reason. The PNG is decoded with `node:zlib` (RGB/RGBA/gray, filters 0–4): it must exist and contain more than one actual pixel color; file size and DOM colors alone never count as nonblank. For each page and width, light body effective background luminance must be strictly greater than dark, paired on `requestedTheme` and `width`. Luminance is evaluated before the single `record()` per capture, so failures live in that capture's `reasons`. Document titles are omitted inside the browser to prevent display-name leakage; every serialized route field redacts numeric/UUID ids and `lesson` and strips other queries and hash — resolved course and lesson ids exist only in the navigate URL and in in-memory validation, never in the manifest or `raw` report. The `designColors` inventory scans every visible rendered element across the whole full page (no 40-element truncation), deduplicates computed foreground/background/border colors, includes gradient stops and SVG `fill`/`stroke`, and records each color's properties and element roles by tag/ARIA role only — no DOM text, id, class or URL. Body colors are preserved separately as `bodyBackground`/`bodyTextColor`. No absolute origin appears in a capture URL, and no raw body text, request URL or console string is logged.

Account privacy: `/account` now enters the baseline with its displayed name masked, including a name outside the synthetic allowlist. Identity classification stays boolean-only; no name text leaves browser memory. If the required region cannot be located, capture still fails with no PNG and the original `unverified-account-display-name` gap. The same masking policy applies to `/`, the public landing/screening pages and every other matrix page; there are no per-page exceptions. The admin dashboard has four mandatory cells; missing credentials or unresolved masks fail them explicitly.

Historical step-1 references under `baselines/chi-9/` are immutable. After independent review and deployment, save live masked references in a new run directory alongside them, with commit, timestamp and manifest provenance; do not overwrite or delete the step-1 PNGs or manifest. Phase A's synthetic pixel fixture verifies masking without creating live reference images.

Outputs: `OUT_DIR/baseline/<page>-<width>-<theme>.png` plus `OUT_DIR/baseline/manifest.json` (`schemaVersion`, `timestamp`, `stagingCommitSha`, `commitShaSource`, `commitShaRequired`, `commitShaOk`, `screenshotKind`, `pages`, `gaps`, `exclusions`, `guard`, `captures`). Each capture includes `stagingCommitSha`/`commitShaSource`, `themeMechanism`, `guardOwner`/`guardBlocked`, `loginDiagnostics`, `designColors`, `bodyBackground`/`bodyTextColor`, `png`, safe `masking` status/count/color metadata, `luminance` and `luminanceDirection`. The runner's redacted `qa-report.json` and `qa-log.txt` carry one result per capture with `guardOwn=` and `commit=` in the detail; its summary `blocked` is the shared runner counter only. Isolated mode closes all contexts and the browser, writes outputs, and exits `0` on all-pass or `2` on any failure; it runs before every other case. A default run does not require the module, add records or change existing counts.

Install (after merge, by Kody): copy **only** the runner, this module, its masking and admin helpers and this README, following the install and rollback records policy above. The earlier per-file install command in this README is unchanged; this separate command is only for the visual-baseline rollout:

```bash
for file in post-deploy-qa.cjs visual-baseline.cjs visual-baseline-masking.cjs visual-baseline-admin.cjs README.md; do cp "ops/qa/$file" /srv/ops/qa/; done
```

Keep the installed `package.json`, lockfile, wrapper, `node_modules` and browsers intact; there are no new packages. Offline tests: `node --test tests/visual-baseline*.test.mjs` (also picked up by `npm run test:unit`). They cover pure helpers plus runtime metadata assembly, discovery and redirect policy with offline mocks/vm; no browser or network is used.
The offline real-browser pixel regression uses installed Playwright only:

```bash
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  node ops/qa/visual-baseline-masking.test.cjs
```

The admin loopback fixture exercises actual guarded login, verified identity, shared readiness and capture, four width/theme pairs, opaque name/email/input pixels before the single PNG write, missing-region refusal without a file, and identity/credential-free outputs:

```bash
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  node ops/qa/visual-baseline-admin.test.cjs
```

It checks opaque masked pixels and unchanged surrounding pixels at both widths/themes, wrapping/multiple/below-viewport names, full-page and viewport captures, and missing/invalid required regions. It uses synthetic `setContent` fixtures, blocks network requests, creates no image files and closes every context/browser in `finally`.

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

- `preview-drafts.cjs` runs draft exclusion/preview checks (isolate with `MODE=preview-drafts`); `PREVIEW_DRAFT_COURSE_ID` selects a synthetic draft and is required before playback writes; `PREVIEW_DRAFT_EXPECT_VISIBLE=true/false` pins a fixture expectation. Set `PREVIEW_DRAFT_COURSE_TITLE` for the regular learner, who cannot discover the title through private REST. No readable draft and no configured fixture produces explicit N/A/skip; grants/enrollments are never changed.

### Capture readiness (CHI9-FLAKE)

Every cell passes one shared readiness gate in `buildCapture`, before snapshot,
privacy masking or screenshot persistence. `networkidle` alone does not establish
client hydration. The gate uses Playwright `waitForFunction` (animation-frame
polling, 15-second deadline) and requires all of:

- An explicit root `data-light`/`data-dark` or `data-theme` matching the requested
  theme; conflicting learner attributes and unresolved/OS-only themes are refused.
- `document.fonts.status === 'loaded'`.
- When visible theme controls exist, the requested `data-theme-mode` is checked
  and controls are enabled. These are existing hydration-dependent app controls.
- Visible submit controls are enabled (including fieldset/ARIA disabled state),
  and visible busy/loading controls have cleared their state.

There is no route exception or fixed readiness sleep. A condition timeout (or a
failed readiness evaluation) yields `capture-error:readiness-timeout` for the cell
and no screenshot. Browser error text is never included. Other route, privacy,
masking, exclusion and manifest policies remain in force.

Offline browser regression, using the existing VPS Playwright installation:

```sh
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers node ops/qa/visual-baseline-readiness.test.cjs
```

The local loopback fixture hydrates via its own delayed script. No test sleep is
used: the persisted PNG must equal a condition-awaited ready rendering at
390/1280, light/dark. Stuck fixtures must time out with zero screenshots/files.
`READINESS_OUT_DIR` optionally retains synthetic PNGs for evidence; otherwise the
test removes only its own temporary directory. `VB_MODULE` can select an extracted
base module to prove the same regression fails before the fix. Run this browser
check under the VPS packaging lock, alongside the existing masking browser check.

### Admin course overview responsive regression

The shared application fieldset resets native `min-inline-size:min-content` and
constrains its maximum inline size. Wide tables scroll inside that keyboard
focusable, legend-named group, including RTL; the document must fit its viewport.
Loading fieldsets expose `aria-busy` to the shared capture-readiness gate.

All four authenticated admin dashboard cells (390/1280, light/dark) additionally
inspect the stable `[data-course-overview="compact"]` group before capture:
exactly one visible group must fit its parent, retain internal horizontal
scrolling, be keyboard reachable, finish loading without an alert, and retain all
ten table headers when populated. Failure is `admin-overview-layout`, with no PNG.
Only geometry/counts/booleans are reported. Empty successful lists remain valid.
The existing document-overflow, admin identity, learner-denial and privacy checks
still apply. No additional application writes or credentials are required.

Run from the repository root under the VPS packaging lock, outside the backup
window, with the existing installed Playwright (no package/browser installation):

```sh
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  node ops/qa/course-overview-layout.test.cjs
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  node ops/qa/visual-baseline-admin.test.cjs
```

The first test renders the actual TSX using the shared test renderer in
`tests/helpers/course-overview-render.mjs`, then measures 390/1280 light/dark
populated, long-title, empty, error, full-card and loading cases. It blocks every
network request, checks native keyboard scrolling and reaches both table edges;
negative mutations exercise the admin geometry gate. `OVERVIEW_OUT_DIR` optionally
retains four synthetic screenshots and geometry JSON. `OVERVIEW_SOURCE` selects an
extracted base TSX for red/green reproduction. No live data or
credentials enter this test. The loopback admin fixture uses that same real
component and proves layout failures refuse PNG persistence. Run these tests from
the checkout, not a partial installed copy lacking application/test sources.

After fresh review, CI and deploy, run the existing full visual-baseline matrix
twice and require all four admin cells plus all 44 existing cells to pass. Retain
shared name/email/input masking: the 16 login/consent/account/purchase-thanks
width/theme hash changes diagnosed after PR #215 reflect intentional opaque
privacy masks. Each needs explicit fresh review/baseline acceptance with its
provenance; the responsive fix does not restore old hashes. Historical baselines
must remain immutable. No baseline is updated by these regression tests.

### Deterministic Chromium raster capture

`browser-launch.cjs` owns the runner's Chromium launch options. Alongside the
existing shared-memory flag, `--disable-partial-raster` prevents repaint history
from changing anti-aliasing blends on rounded borders (the admin worker alert
previously varied by one RGB level at 22 corner pixels). The entire alert remains
visible; this mechanism adds no mask, pixel tolerance, application style change,
or readiness wait. Existing font readiness, disabled screenshot animations and
privacy masks continue to apply. Full raster may change reference pixels; every
new difference still requires baseline review before acceptance.

Copy `browser-launch.cjs` alongside `post-deploy-qa.cjs` when installing the runner.
Offline browser regression, using the installed Playwright/browser assets:

```sh
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  node ops/qa/browser-raster.test.cjs
```

The regression consumes the production launch options and compares entire PNG
bytes at 390/1280 in light/dark across two fresh Chromium processes. It visibly
repaints a synthetic alert's border and restores it four times per cell, requiring
every restored capture to equal the initial capture. `RASTER_OUT_DIR` optionally
retains synthetic PNGs and hash results outside the repository. No staging access
or credentials are used. Unit configuration/integration contracts run with
`npm run test:unit`; existing admin, readiness and masking browser suites remain
required. The regression exports `runRasterRegression({launchOptions, outDir})`
for the same-test negative control with prior production launch options; the
production runner has no option override.

### Preview draft video save/restore

`preview-drafts-network.cjs` centralizes same-origin authenticated GETs and the
runner's routing guard. GETs send `Origin: new URL(BASE_URL).origin`, reject
foreign/credential-bearing URLs before sending, and set `maxRedirects: 0`.
Every redirect fails closed, including same-origin redirects. Headers are scoped
to the API call, so third-party iframe requests do not inherit them. Browser
contexts block service workers to keep UI requests subject to routing.

Both authenticated learner branches and the isolated anonymous context check
`/courses/masa-banishima`, `/courses`, and `/sitemap.xml` before playback. The
landing page must return 200; catalog/sitemap may return 200 or the baseline 404
when those routes do not exist. Auth errors, redirects and server errors fail.
Each response must exclude the selected draft title and learner link. A missing
known title fails coverage rather than claiming a regular learner proved title
exclusion. Anonymous REST and learner-page exclusion remain separate assertions.

On staging, only the explicitly selected synthetic draft video lesson enters a
progress step. During that step only its registered page/context can POST to
exact same-origin `/api/progress-action` (action `view`) and
`/api/progress-position`, with matching course/lesson IDs. Permission is revoked
in `finally`. Other pages, contexts, methods, destinations, paths and fixture IDs
cannot inherit it. Login POSTs remain same-origin; the existing mock playback
page permission stays separate. `/api/lesson-duration`, completions, surveys and
all unrelated writes remain blocked and visible in the blocked-request report.
The real player attempts a duration-cache write: this is intentionally denied,
and is not evidence that the scoped progress save failed.

A separate staging playback permission surrounds only `exercisePreviewPlayback`,
including activation and reload. Only the `preview-drafts` guard on its registered
page/context permits HTTPS POSTs to exact `www.youtube.com` or
`www.youtube-nocookie.com` hosts at exactly `/youtubei/v1/player`, `/youtubei/v1/next` and
`/youtubei/v1/log_event`, the paths observed in Q1. Unrelated API operations
and nested paths are denied.
A registration-bound synchronous check immediately before dispatch prevents
pending header inspection or cleanup races from extending permission.
It is revoked in `finally` on success or failure; progress scope alone cannot
permit these requests. No context-wide headers or blanket page exemption is used.
External player POSTs carrying Cookie, Authorization, Proxy-Authorization, or the
application Origin are aborted. Native YouTube Origin is preserved. This fails
closed rather than relying on a Cookie header override, which Playwright ignores.

Googlevideo media GET/range requests already pass the read policy; no media POST
exception is needed. Waa `/$rpc/google.internal.waa.v1.Waa/GenerateIT` and
`/api/stats/qoe` POSTs remain blocked: the observed failures do not establish that
these anti-abuse/telemetry requests are required for playback. Live playback must
still prove this minimal allowance sufficient; offline tests make no such claim.
`app/(learner)/_components/youtube-player.tsx` lines 197–211 treats lesson-duration
as a best-effort list-view cache with ignored failure; its independent position
save at lines 306–339 reads duration from the local player. Thus no
`/api/lesson-duration` permission is granted, even during playback.

`preview-drafts-playback.cjs` clicks the lesson activation control, requires a
real YouTube iframe/media element, observes at least two seconds of playback,
pauses through the iframe control, and correlates a successful position response
to the selected lesson. The response must confirm the stored position. It then
reloads the document, activates the player again, and checks both its server-fed
`start` parameter and actual media time against the saved position. No mocked
YouTube response or direct API mutation substitutes for this proof. A failed
player, save or restore fails the run; successful paths stop the player before
closing permission. The saved position remains on the synthetic QA lesson.

Offline regressions (no browser, network or credentials):

```sh
node --test tests/preview-drafts-{origin,network,qa}.test.mjs
```

These cover Origin/redirect boundaries, foreign-destination rejection, installed
guard decisions, permission cleanup, authenticated/anonymous public exclusions,
activation/save/reload success and injected player/save/restore failures. Live
YouTube availability and browser behavior require the separately authorized
staging rerun; offline stubs do not establish live playback.

The preview progress guard accepts the player capture clock’s numeric epoch-millisecond timestamps and valid date strings, matching the endpoint contract. Offline playback fixtures pass representative view/position requests through the installed guard before returning responses.

### External YouTube refusal

Real preview playback observes only POST `/youtubei/v1/player` responses from
`https://www.youtube.com` or `https://www.youtube-nocookie.com` in the selected
embed frame. If an initial player readiness/control/advancement wait times out and that player reports exactly
`playabilityStatus.status=LOGIN_REQUIRED`, playback advance, position save and
reload restore each record `status: "external-skip"`, `ok: null` and a fixed reason.
These checks remain unverified; raw YouTube bodies/reasons are never logged.
Only the latest selected-frame player response can establish refusal; response
arrival order is preserved even if an earlier JSON body completes later. New HTTP,
JSON or non-login player errors invalidate previous refusal evidence. Other
statuses, URLs, frames, malformed responses and ordinary timeouts fail. JavaScript,
reporting and activation/navigation failures always propagate, even with refusal.
Position save/restore failures after media advances always fail, even if an earlier
player response contained LOGIN_REQUIRED. Observation/listeners close before those
application assertions and scoped write permissions always close normally.

Every runner summary includes `passedCount`, `failed`, `externalSkipped`, `status`
and `passed`. External skips count in total, never in passedCount or problems;
status is `external-skip` and passed=false. Exit0 means no actual failures/problems,
so consumers must inspect status to distinguish incomplete external coverage from
pass. Any actual failure/problem takes precedence and yields exit2. JSON rows and
human logs explicitly retain EXTERNAL SKIP plus its reason. Offline regressions:
`node --test tests/preview-drafts-qa.test.mjs tests/qa-results.test.mjs`.

## Shared text output sanitizer and complete rollout closure

`log-sanitizer.cjs` owns email/password/token redaction for runtime text. Main
runner callbacks protect preview helpers; the final file boundary also sanitizes
report root fields, nested values, JSON keys, logs and errors. Q3 and CHI9 report
and fixture writers use the same boundary. Visual manifests refuse email-bearing
identity fields (page/auth/viewport/theme identifiers, screenshot/file paths and
kinds, route identities including `expectedPaths`, complete `png` and `identity`
metadata, hashes, schema/timestamp and commit provenance) before writing rather
than silently changing capture identity. Protected arrays/objects must also remain
exact, including their keys; valid values are preserved unchanged. Other manifest
text is sanitized. Historical manifests are never rewritten. PNG buffers bypass
text sanitization, retaining their bytes and SHA256 hashes. Specialized visual
route/title/privacy policies still apply before this final boundary.

All nonempty environment variables ending in `_EMAIL` (including
`STAGING_ADMIN_QA_EMAIL`, `STAGING_LEARNER_QA_EMAIL`, `STAGING_TEST_USER_EMAIL`,
`TEST_USER_EMAIL`, `PROD_TEST_USER_EMAIL`, `Q3_TEST_EMAIL`) are matched exactly,
case insensitively. A conservative generic email matcher also catches addresses
with dotted domains, multiple occurrences and uppercase. `%40` and JSON Unicode
escapes (including fully escaped strings and doubled backslashes) are matched
through a decoded projection. Matching also searches the original text so configured
values containing literal `%40` or `\u0041` sequences remain protected, including
their JSON-escaped spelling in captured serialized text. Configured values are not
decoded: raw and projected matches are merged in original text
coordinates before replacement. Configured passwords, health tokens and ping URLs
remain case sensitive; configured email aliases remain case insensitive.
Unrelated words, `at`, package names and ordinary
paths retain their original representation. `[REDACTED]` replaces matched addresses.
Existing configured passwords, health tokens, ping URLs and bearer-token
protections remain shared. Generic discovery consumes each local-part run once
and checks a domain only immediately after an actual `@`. Healthcheck matching
consumes each complete URL candidate before checking for `hc-ping`; repeated URL
prefixes without that marker therefore do not rescan the token. Projection decoding
also consumes entire backslash runs, including those without a Unicode escape.
These scans preserve ordinary in-budget long tokens rather than discarding them
or repeatedly backtracking over their suffixes. This is a conservative output filter, not an RFC email
validator or a general PII detector; obfuscated addresses outside those encodings,
names and arbitrary unconfigured secrets are outside its scope. Colliding keys
that redact to the same key retain the last value. No global filesystem patch or
global environment mutation is used.

Conversion failures produce only `[QA output withheld: sanitization failed]`;
JSON conversion failures produce a valid JSON string containing that message.
Filesystem failures throw generic errors without the path or original exception.
No raw fallback is written. Unsafe manifest identities fail before a file write.
The sanitizer CLI catches its own errors without printing argv, environment or
stacks. Node entrypoints and shell wrappers capture child stdout/stderr before
any sink, including startup/dependency errors. Capture is delayed until stream
completion and bounded to 1 MiB per stream; overflow discards that entire stream
and emits the generic message. UTF8 and email/escape sequences can span arbitrary
chunks. Child exit codes, including nonzero codes, are preserved; signal exits
use conventional 128+signal codes. Shell log lines pass through `--text` before
redirection. Node must already be on PATH to bootstrap capture; env files and
node-env scripts remain trusted executable shell configuration. Do not enable
shell tracing, which runs outside these output boundaries.

Parent/operator rollout after independent review and merge: record the previous
deployed Git SHA and installed file hashes under the prescribed locks, following
the install and rollback records policy above; inventory historical baselines.
Install this complete runtime closure together, preserving installed
package/lock metadata, dependencies,
browsers and historical baselines. No dependency installation is needed. The
canonical wrapper is not invoked during source verification.

```bash
cp -- ops/qa/post-deploy-qa ops/qa/log-sanitizer.cjs ops/qa/post-deploy-qa.cjs \
  ops/qa/qa-results.cjs ops/qa/browser-launch.cjs ops/qa/q2-*.cjs \
  ops/qa/theme-icon-only.cjs ops/qa/preview-drafts*.cjs \
  ops/qa/visual-baseline.cjs ops/qa/visual-baseline-admin.cjs \
  ops/qa/visual-baseline-masking.cjs ops/qa/q3-account-name.cjs \
  ops/qa/chi9-hero-colors.cjs ops/qa/chi9-learner-art-render.cjs \
  ops/qa/chi9-learner-controls-fixture.cjs ops/qa/chi9-learner-palette-fixture.cjs \
  ops/qa/chi9-*-colors.sh ops/qa/chi9-*-fixture.html ops/qa/README.md /srv/ops/qa/
```

Verify the installed closure against repository hashes and verify the historical
baseline inventory is unchanged before running any approved QA. Offline regression
(no application or browser needed):

```bash
node --test ops/qa/log-sanitizer.test.cjs ops/qa/post-deploy-qa-cleanup.test.cjs
```

The regression executes actual runner output closures with synthetic fixtures,
writes an actual Q3 report, checks escaped keys/values and failure boundaries,
exercises split stdout/stderr and UTF8 through the CLI, verifies early failures,
and preserves PNG bytes and manifest hashes/identity. These are synthetic offline
proofs, not staging evidence. The test scripts themselves are developer harnesses,
not installed runtime output entrypoints.

## KOD-111 isolated resume thumbnails

`MODE=resume-thumbnail` exits before the broad runner (especially its progress-writing playback cases). It accepts only `TARGET=staging` at the exact staging origin and requires `KOD_THUMB_FIXTURE_SOURCE` to be an explicit absolute local repository path containing app code, tests and installed app build dependencies. Playwright and browsers resolve only from the existing `/srv/ops/qa` installation; no new dependencies or QA installation are needed for writer validation. `resume-thumbnail.cjs` and `resume-thumbnail-hydration.cjs` must accompany `post-deploy-qa.cjs` when the parent installs the reviewed package later.

The matrix is 390/1280 × light/dark. Live mode authenticates the existing learner and verifies learner ID 6 before reading `/learn` and `/learn/3`, recording continue counts without activating a card or player. Service workers are blocked. The context guard permits GET/HEAD and only the exact staging `/api/users/login` POST; all other writes (including hydration's view requests) are aborted and recorded. It creates no playback/progress fixture on staging. No live learner text or screenshots are persisted; screenshots contain synthetic data only.

Each cell then mounts the actual `ContinueCard`, `ContinueHint`, `VideoThumbnail` (recording size) and `LearnerTheme` from the chosen repository in a separate offline page. `tests/resume-thumbnail-fixture.tsx` supplies only synthetic props and component mounting, without UI imitation or player effects. Deterministic image responses exercise decoding success, HTTP 404, network failure, recovery after changing source and invalid IDs. The runner asserts dimensions, 16:9 ratio, decorative semantics, token background and retained enabled continue control. Twenty screenshots are visibly labelled **SYNTHETIC**; `resume-thumbnail.json` distinguishes `live-read-only`, `live-not-run` and `synthetic-actual-components`. Live absence is recorded explicitly and synthetic evidence remains labelled even if a live target exists.

Writer's offline-only validation through the installed sanitized wrapper, using the uninstalled repository QA files:

```bash
# Run inside the job's plain blocking shell/status wrapper and packaging flock,
# outside 03:45–04:30 Asia/Jerusalem. Do not nest another packaging lock.
export NODE_PATH=/srv/ops/qa/node_modules
export QA_ROOT=/absolute/job/work/ops/qa
export KOD_THUMB_FIXTURE_SOURCE=/absolute/job/work
export MODE=resume-thumbnail KOD_THUMB_OFFLINE=1
export QA_ENV_FILE=/dev/null HC_PING_URL=
export STAGING_TEST_USER_EMAIL=synthetic@example.invalid
export STAGING_TEST_USER_PASSWORD=synthetic-offline
export STAGING_HEALTH_TOKEN=synthetic-offline
export PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers
bash /srv/ops/qa/post-deploy-qa staging
```

This mode blocks every external request and never logs into staging. The installed wrapper creates the evidence directory under `/srv/ops/qa/runs`; the QA code is selected with `QA_ROOT` and is not installed. For the parent's later installed staging verification, use the reviewed source path, installed QA root and configured learner-6 secret file; omit `KOD_THUMB_OFFLINE` and all synthetic credential overrides. Keep `HC_PING_URL` disabled for this isolated task. Preserve the sanitizer, take the packaging/staging locks under the parent's rollout procedure, and retain the JSON and all four cells' synthetic screenshots as evidence. Do not run broad playback cases to manufacture a missing live target.

The isolated case also server-renders the actual continue variants and recording-size thumbnail, waits for completed 404/network/success requests before hydration, and verifies a working hydrated continue button handler. Pending images must survive hydration and subsequently decode. It asserts decorative fallback and original responsive dimensions at every width/theme cell, with sixteen additional labelled synthetic SSR screenshots. `tests/resume-thumbnail-hydration-fixture.tsx` supplies the identical server/browser tree.

When a live continue target exists, its actual artwork must be a complete decoded image at the validated YouTube URL shape or a sized decorative fallback; labels alone do not pass. Missing targets stay explicit and never cause progress creation. Live captures use only `captureMaskedScreenshot` from `visual-baseline-masking.cjs`, with the login email supplied as a sensitive value; persisted results contain artwork booleans, counts and masking metadata, never learner DOM/text. The parent may use its separate read-only live matrix script; the writer's offline runs do not contact staging.

### CHI-9 custom admin palette

Versioned offline entrypoint: `bash ops/qa/chi9-admin-colors.sh <repo> <base-source-directory> <output>`.
The base directory contains the seven original component paths listed in
`chi9-admin-fixture.cjs` from `3c86fa06c02b48e07aede2084598e2bdc5b3c9a1`.
The entrypoint owns the packaging lock and excludes the backup window; do not
wrap it in another lock. It requires the repository dependencies for esbuild,
React and Payload CSS, plus **only** `/srv/ops/qa` Playwright/browser installs.

Install the shell entrypoint, comparator and fixture together with existing
`log-sanitizer.cjs` and `browser-launch.cjs` dependencies using the install and
rollback records policy above, including hash verification. No installation is
performed by the writer.
The installed shell delegates to the versioned comparator in `<repo>`.

This fixture mounts actual admin components with synthetic Payload hooks and
local fetch responses, exercises preview/error/permission states and disabled
controls, and compares exact base/after computed colors, geometry and PNGs at
390/1280 light/dark. It never clicks send, copy confirmation, payment, or
suppression mutation actions. Network requests and browser errors fail the run.
Base/after PNGs and computed JSON, `results.json`, and `browser.status` are saved
under `<output>`. The shared browser launch options prevent partial-raster edge
noise without masks or tolerances. See `docs/admin-color-tokens.md` for scope.

Retain the existing marketing, learner artwork, learner controls and learner
palette entrypoints and fixtures; the admin fixture adds coverage. Parent-run
installed live visual matrix and fresh independent review are still required.

### CHI-9 standalone unsubscribe and inline email palette (b2)

Run `bash ops/qa/chi9-email-colors.sh <absolute-repo> <absolute-output>` from a
plain blocking wrapper that records its exit status. This entrypoint owns the
packaging lock and rejects the 03:42–04:30 Asia/Jerusalem backup window; do not
wrap it in another packaging lock. Playwright and browsers come exclusively
from `/srv/ops/qa`. Repository dependencies provide esbuild; nothing installs.

The comparator verifies frozen original-source hashes against base
`8738c107206f1a12ec40bfa2380340c906d18c37`, then bundles/imports the actual standalone
SSR renderer. At 390/1280 it compares all five branded responses under automatic
light/dark and explicit light/dark against the opposite OS setting. It captures
normal, hover and keyboard focus states, live system/storage theme changes and
CSS-only automatic fallback. Inline email cases cover body links, buttons,
empty optionals, unsafe CTA omission and escaping in both OS schemes. All
computed element/pseudo colors and geometry and every PNG byte must equal base.
Before/after PNGs, computed JSON and `results.json` are synthetic local proof.
Routes fulfill only fixture HTML and known local fonts/mark; all other requests
fail, including POSTs and external requests. No links or forms are activated.

Parent integration: install the reviewed `chi9-email-colors.sh` and
`chi9-email-colors.cjs` with existing `log-sanitizer.cjs` and `browser-launch.cjs`
through the install and rollback records policy above, including hash
verification. The installed shell selects the comparator in the explicit
repository; retain its frozen test fixtures and
`tests/b2-base.mjs` as dependencies. This additive offline fixture leaves all
existing CHI-9 entrypoints runnable. The parent's required installed live visual
matrix remains separate; offline parity is not deployment or live E2E proof.

### Existing saved resume position (KOD-RESUME-R2)

The isolated `MODE=resume-thumbnail` case can also check an **existing** saved
position for staging preview learner 6, course 3, lesson 7 (`QA 1`). Set
`KOD_RESUME_EXPECTED_POSITION_SECONDS=83` (or its current saved positive integer,
maximum 43200), with live mode and the usual staging learner-6 credentials.
Do not set `KOD_THUMB_OFFLINE`. This option rejects offline mode and other
origins/targets. It never creates or resets progress. If no card exists, it fails.

Use the existing sanitized wrapper, locks and explicit fixture repository above:

```bash
export MODE=resume-thumbnail KOD_RESUME_EXPECTED_POSITION_SECONDS=83
export KOD_THUMB_OFFLINE=0 HC_PING_URL=
# QA_ENV_FILE supplies the usual staging learner-6 configuration in memory.
bash /srv/ops/qa/post-deploy-qa staging
```

All four width/theme cells retain the artwork assertions and masked card captures.
They additionally check the exact lesson/time label, library CTA href, and click
both the library link and course card button. Each landing must select
`/learn/3?lesson=7` and pass the saved second into the real YouTube iframe's
`start` parameter. `saved-landing-*.png` and `savedPosition` JSON record that proof.
The unchanged GET/HEAD/login guard blocks view/progress and third-party POSTs;
view-save warnings may therefore appear in captures. Media playback may be
externally unavailable (including YouTube LOGIN_REQUIRED) and is not asserted.
Keep `resume-saved-position.cjs` with the runner package when installing it.

## CHI-9 stage 5 — post-deploy gate (staging only, read-only)

`chi9-post-deploy-gate.sh` is the staging-only entrypoint; `chi9-post-deploy-gate.cjs`
is the gate. It reuses the shared 48-cell matrix and capture owner
(`visual-baseline.cjs`), whose optional per-capture observer collects the axe audit
on the SAME live page after the masked PNG is written. It never runs a second
browser traversal and never writes application data. The broad
`post-deploy-qa.cjs` progress/playback cases are not entered.

The public entrypoint refuses any target but staging and any origin other than the
exact `https://course-hub-private-preview.onrender.com` (prod/main, wildcard
`onrender.com`, lookalikes, credentials, paths/query/fragment and loopback are all
refused) before secrets, browser or output side effects. `STAGING_COMMIT_SHA`
(full 40 hex, supplied externally after Render GET) is required. Callers own the
staging/packaging locks (`heavy.sh`, `staging-lock.sh`) and root-owned staging QA
credentials; the gate reads no secrets and nests no locks.

Inputs:
- Accepted pointer `current.json` (`schemaVersion`, `status: ACCEPTED`,
  `manifestSha256`, `captureCount: 48`, staging commit). The manifest hash,
  identity set, every capture PNG hash and safe contained paths are validated
  before any comparison. The pointer's `manifest` lives under its
  `baselineDirectory`.
- Candidate manifest/PNGs from the shared capture, with one successful pinned-axe
  observation per cell (48 distinct). Missing, empty or errored audits fail;
  incomplete results are preserved separately and never excuse violations.
- `chi9-visual-allowlist.json`: versioned, bound to the exact baseline manifest.
  Identical full RGBA pixels pass. Different pixels require both reviewed PNG
  hashes to match the entry exactly; a new digest fails.
- `chi9-axe-known-debt.json`: exact page/rule/effective-node-impact/full-target
  matches only. Serious/critical findings gate; moderate/minor and best-practice
  findings are reported. No wildcard, substring or impact-only matching.

Visual comparison decodes full PNG dimensions and ALL RGBA bytes; identical
pixels pass even when compression or metadata differs. Failures expose sanitized
fixed reason codes and counts only.

Exit contract: `0` pass, `2` regression/policy refusal (including origin refusal),
`1` execution/input/integrity failure. The gate retains `gate-result.json` in the
explicit output directory with counts and privacy-safe cell/rule/selector evidence.
Stdout and `gate-summary.txt` contain a short counts summary.

Offline tests (synthetic data, no staging/browser):

```sh
node --test ops/qa/chi9-post-deploy-gate.test.cjs
```

Browser comparator regression (installed Playwright only, synthetic local page):

```sh
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
  node --test ops/qa/chi9-post-deploy-gate.browser.test.cjs
```

Live run (after install and Render SHA verification, under caller locks):

```sh
STAGING_COMMIT_SHA=<40-hex> BASE_URL=https://course-hub-private-preview.onrender.com \
  /srv/ops/qa/chi9-post-deploy-gate.sh staging /path/to/out
```

The shell forwards `--target staging --baseUrl <origin> --outDir <out>
--baseline-pointer <pointer> --allowlist <file> --known-debt <file>` to the gate.
It reads no secrets itself; credentials stay in the established env file.


Visual policy format (`chi9-visual-allowlist.json`):

```json
{
  "schemaVersion": 1,
  "baselineManifestSha256": "<64 hex>",
  "inheritedBaselineExplanations": [
    {"cell": "<page>-<width>-<theme>", "reason": "Already incorporated", "evidenceRef": "<reviewed evidence>"}
  ],
  "entries": [
    {"cell": "<page>-<width>-<theme>", "reason": "Reviewed cause", "evidenceRef": "<reviewed evidence>", "baselinePngSha256": "<64 hex>", "candidatePngSha256": "<64 hex>"}
  ]
}
```

A differing image passes only for that exact reviewed PNG pair. Inherited
explanations describe pixels already in the baseline and grant no exemptions.
To add an explained diff, retain the before/after PNGs and pixel evidence, establish
the cause, and add its cell, reason, evidence reference and both hashes in a
separate reviewed PR. Never widen policy merely to turn a live failure green.
Baseline pointer changes only by Kody/Aharon decision.

Known-debt format (`chi9-axe-known-debt.json`): `schemaVersion: 1` and `entries`,
each with `page`, `rule`, `impact`, exact `target` array, `reason`, `evidenceRef`.
The only accepted entries are page `admin-dashboard`, rule `label`, impact
`critical`, target `["#react-select-_r_1_-input"]`, and the same page, rule
`aria-hidden-focus`, impact `serious`, target `[".dropdown-indicator"]`.
They record Payload DashboardBreadcrumbDropdown debt; no rules are disabled.
A changed page, rule, impact or full selector signature fails. Policy changes
require evidence and independent review, with no application suppression.

The immutable, hash-validated baseline may contain successful documented
alternate-route metadata (`fails:false`, `na:false`). Candidates may reuse only
those exact per-cell gap reasons. Failed/missing captures and new gaps still fail.
Moderate/minor findings are retained as rule/impact/node counts; incomplete results
(including axe's null impact) are retained separately. Synthetic browser evidence
includes passing and seeded failing PNGs at both390 and1280; set
`GATE_BROWSER_OUT_DIR` to retain it at an explicit location.

### CHI-9 stage 5 — explicit learner identity, re-baseline and allow-list rebind (append)

There is **one** identity policy in the shared login identity check, threaded as
`expectedLearnerId` through `runVisualBaselineCase` -> `loginViaRealForm` ->
`readUsersMeIdentity` -> `evaluateLoginIdentity` in `visual-baseline.cjs`. It is
always explicit: the dedicated re-baseline learner id is `6`. There is no legacy
default id 2 and no tolerated missing response id. An omitted, `null`, blank,
malformed or non-safe-integer expected id fails closed with reason code
`identity-id` **before any browser context, login or navigation**. An actual
staging response id must be a positive safe integer or a canonical decimal string
and must equal the expected id; missing, unsafe and coercible malformed IDs fail.
On HTTP loopback/disposable origins there is no staging id constraint, but the
explicit expected id is still mandatory.

When the login POST JSON is unavailable, the approved same-origin GET
`/api/users/me` fallback still runs through the safe GET resolver, and its failed
reasons/booleans are preserved in the login diagnostics. A meaningful POST
mismatch (email, role or id) is preferred over a missing `/me` fallback, so a real
mismatch is never masked by the fallback.

The re-baseline manifest records a privacy-safe `captureIdentity`:
`{ schemaVersion: 1, expectedLearnerId: 6, learnerClass: "dedicated-id-6",
identityVerified }`. `identityVerified` is derived only from actual successful
learner login diagnostics (email/role/id match and session cookie); a failed login
never asserts verification. The binding contains no email, name, token, cookie or
raw login response. Every capture also records `png.fullPage` and the full staging
commit SHA, and the root commit metadata must agree with every cell.

The documented re-baseline entry point is the isolated runner:

```sh
STAGING_COMMIT_SHA=<full-40-hex> EXPECTED_LEARNER_ID=6 \
MODE=visual-baseline Q2_ONLY=visual-baseline \
/srv/ops/qa/post-deploy-qa staging
```

Caller-held staging/packaging locks (`heavy.sh`, `staging-lock.sh`) stay with the
operator. Dedicated learner credentials are supplied only by operator memory or
the established environment; the writer runs no live capture, gate or deploy in
this phase. Before any rebind, back up the old pointer and policy and record their
SHA256 values; rollback is an explicit atomic restoration of those exact bytes and
hashes, never an implicit fallback. The previous baseline is immutable: keep its
manifest, PNGs and pointer. `acceptedExplainedThumbnailCells` never carries over;
inherited explanations are metadata only and grant no future diff exemption.

Offline rebind (explicit operator action, no browser/network/installed-policy
write by the writer):

```sh
node ops/qa/chi9-rebaseline.cjs \
  --rebind-allowlist-to /path/to/new/manifest.json \
  --expected-learner-id 6 \
  --allowlist /path/to/chi9-visual-allowlist.json \
  --reason <job-id-or-review-reason> \
  --audit /path/to/new/rebaseline-audit.json
```

The CLI validates the full 48-cell matrix, successful captures, fullPage PNGs,
root/per-cell full commit SHA agreement, contained regular PNG files and hashes,
the explicit capture identity and the actual successful learner login evidence
before any write. It changes **only** `baselineManifestSha256` and the optional
`captureIdentity` binding; `entries` and `inheritedBaselineExplanations` remain
deeply identical and pair matching is never widened. Publication uses an
exclusive same-directory temporary regular file, preserved permissions, fsync
before rename and a directory fsync after; symlink, nonregular, non-writable
targets and initial audit failures (including directory fsync) are refused with
original policy bytes unchanged. The audit starts as `pending`; after durable
policy replacement it is atomically finalized as `published`. A pending audit
requires checking its old/new hashes; it never confirms publication. Policy
directory-sync or final audit failures can occur after replacement: the CLI
returns nonzero with `publication-uncertain`, and operators must inspect the
policy hashes before taking further action. Failed temporary evidence is retained. The audit file is separate from the
policy and records old/new manifest and policy SHA256, old/new identity binding,
reason, commit, timestamp and source manifest without PII.

The gate accepts a legacy allow-list without a binding (old baseline stays
readable pending explicit migration). A new binding is accepted only when it
matches the identity in the hash-authenticated manifest and is verified; there is
no silent auto-rebind and no acceptance on manifest mismatch. For a verified,
explicitly rebound manifest, an unchanged reviewed pair may remain as history
when its exact candidate PNG is now the baseline. This does not widen runtime
pair matching: reverse differences and new candidate hashes still fail. Legacy
policies keep their original baseline-hash requirement.

Incomplete axe results are counted as **rule observations/entries**, not axe
node/target counts. The human summary says "incomplete rule observations"; the
machine fields `incompleteCount` and `incompleteNodes` are kept for compatibility
with the same units (rule observations, not nodes), and the additive
`summary.incompleteRuleObservations` carries the same count explicitly.

Offline tests (no browser, network or credentials):

```sh
node --test ops/qa/visual-baseline-identity.test.cjs
node --test ops/qa/chi9-post-deploy-gate.test.cjs
node --test ops/qa/chi9-rebaseline.test.cjs
```

Partial-install contract for this change: after merge, follow the install and
rollback records policy above to record the previous deployed Git SHA and
installed file hashes before replacement, then copy **only the changed `ops/qa`
files** (`visual-baseline.cjs`,
`post-deploy-qa.cjs`, `chi9-post-deploy-gate.cjs`, `chi9-rebaseline.cjs`, their
test files and this README) into `/srv/ops/qa`, keeping the installed
`package.json`, `node_modules`, browsers, baselines and fixtures intact. No new
packages; no dependency installation. This section documents behavior only and
contains no secrets or PII.

## KOD-134c — staging-only synthetic Google registration and DB state (HTTP)

The CHI-9 gate keeps its existing visual/axe comparison and now uses the
single-learner enrollment proof described in [enrollment-e2e.md](enrollment-e2e.md).
It no longer invokes the separate two-identity Google registration lifecycle.
The bounded HTTP lifecycle remains available to standalone callers through
`ops/qa/google-registration-http.cjs`: no browser, capture file, Render one-off,
course id, coupon, consent form, payment or email work. The
KOD-134 browser case (`ops/qa/google-registration.cjs`) remains for its existing
offline coverage but is not invoked by the staging gate.

Seam (`auth/google-qa.ts`, wired in `auth/google-config.ts` and
`auth/google-live.ts`): enablement requires ALL of `APP_ENV=staging`,
`QA_GOOGLE_MOCK_ENABLED=true`, capture email configuration, Render service id
`srv-dc3hk5gu01pc73emb7n0`, and the exact public origin
`https://course-hub-private-preview.onrender.com`. `NODE_ENV` is not a switch:
the staging start script intentionally runs production Node mode. Production
service ids/hosts (including `gameofcreation.tech` and subdomains),
missing/unknown markers and contradictory public URLs disable the seam. A
present but invalid real Google credential is refused, never downgraded to the
mock.

Identity is never caller-supplied. Email and subject are derived from a random
32-hex run id plus fixed entry labels (`login`, `course`) on `example.invalid`.
The mock code is PKCE-bound to the real attempt state; normal state expiry,
one-time consumption, cookies, identity resolution and session creation still
run. Hidden `google_subject` is never requested as an HTTP field.

Operator input for the gate/runner (existing variables only; no new staging env
key is required):

- `APP_ENV=staging`, `QA_GOOGLE_MOCK_ENABLED=true`, `RENDER_SERVICE_ID=<staging>`
  and `BASE_URL=https://course-hub-private-preview.onrender.com`.
- `QA_GOOGLE_RUN_ID=<fresh 32-hex>` (the runner generates one when absent).
- `QA_VERIFIED_STAGING_DB_HOST` and `QA_PRODUCTION_DB_HOST`: the operator's
  read-only Render/jq proof that the configured staging and production database
  hosts differ. The helper compares only presence/inequality; it never connects
  to a database and never prints a value.
- `TEST_USER_EMAIL` / `TEST_USER_PASSWORD`: the existing QA admin credential,
  supplied privately in the operator process. The helper logs in over
  `POST /api/users/login`; it is never passed to a browser, log or staging env.

The lifecycle: admin login; exact synthetic-email collision read for both fixed
identities (an existing row refuses before any auth write); real
`POST /auth/google/attempt` then `GET /auth/google/callback` with the actual
state, attempt cookie and synthetic code. The callback must be `303` with the
exact `/courses/masa-banishima/consent` location and a learner session cookie.
The attempt uses that existing return target so the real callback skips course
access lookups even when registration is open. The location is only validated:
redirects are never followed, no course/consent page is fetched, and no
Google/Render request is made. A session-authenticated
`/api/users/me` read establishes each identity (ordinary enabled learner, IDs
distinct, never user 4). The second identity is signed in again with a fresh
attempt and the same mock subject: same ID, no duplicate user. Existing QA-admin
ID reads then verify the exact run-owned users and, with `depth=0`, minimal
selects and no course filter or population, that each identity has zero
enrollments, course-consents, coupon-redemptions, payments and email-sends
before and after the repeat. The learner's enrollment collection GET must stay
`403`; no course is probed, even to test a denial. No course is linked, read or
changed, and no consent, coupon, payment or email is created.

Requests are limited to a fixed route/method allowlist on the exact canonical
origin, with a bounded timeout and response size, manual redirects and safe
cookie parsing. Course, course-content, consent-submit, coupon, payment, mail,
admin-write and Render paths are refused. Output contains only counts, status
codes, booleans and masked addresses (first two characters + `***` + domain);
raw responses, bodies, tokens, cookies and credentials are never logged.

Run the thin runner (the gate uses the same lifecycle internally):

```sh
QA_GOOGLE_RUN_ID=<32-hex> node tests/qa_google_registration_runner.mjs
```

`ops/qa/google-registration-fixture.ts` is now a thin TypeScript adapter over
the same helper for the offline unit tests. It exports the host-proof check and
the helper reference; it no longer connects to a database, reads a course,
creates a coupon or renders/captures email. Its legacy `prepare` /
`verify-capture` actions and the Render one-off bridge contract are removed. No
capture is created or deleted by the staging gate.

Local tests (no staging, network or credentials):

```sh
node --test tests/google-qa.test.mjs
node --test tests/google-registration.test.mjs
node --test ops/qa/chi9-post-deploy-gate.test.cjs
```

The gate tests inject a transport and cover the normal two-identity/repeat
lifecycle, collision before writes, wrong identity/role/disabled/protected user,
duplicate on repeat, nonzero rows, malformed/paginated responses, admin auth
failure, the required `403` deny and the route allowlist. Origin/production
marker regressions stay in `tests/google-qa.test.mjs`.

`tests/google-registration-db.ts` extends the existing disposable migrated
PostgreSQL proof path (CI `tests/google-db-proof.mjs`) with the real
registration/course-linking flow and the QA identity/repeat/link refusal. In the
same process it drives the real `workEmails` dispatch with
`EMAIL_TRANSPORT=capture`, the real capture transport and a test-local capture
directory, asserting the rendered welcome once for a new learner and no
duplicate for an existing learner. It cannot run on a box without PostgreSQL.

Install/rollback follows the records policy above: record the previous deployed
SHA and installed file hashes, verify them against the previous versioned
sources, stop on mismatch, copy only changed QA files plus this README, retain
the installed package/dependencies/browsers/baseline metadata, and verify
post-copy hashes. No installed-tree backup copies. Rollback requires approval.
This section documents behavior only and contains no secrets or PII.

No bridge, course id or capture-file contract remains. The old
`QA_GOOGLE_FIXTURE_BRIDGE` / `QA_GOOGLE_COURSE_ID` inputs are no longer read, and
no Render job or one-off is used. Reruns use a fresh run id and retain the
synthetic QA rows; normal app authentication-row cleanup is unchanged.
CI's normal unit entry imports all offline gate contracts plus the exact prod
service/host marker matrix through the live exchange/verify selectors.

### Content theme gate

`CONTENT_THEME_OUTPUT=/absolute/output timeout 540 node /srv/ops/qa/content-theme.cjs`
checks the text lesson `/learn/4/10`, course4, library, signed-out login and account
at1280 and390 in both modes (20 PNGs + `content-theme.json`). The mandatory
CHI-9 post-deploy gate runs the same check before its visual baseline. Only the
configured staging origin and verified synthetic learner6 are allowed. All page writes, including
lesson view-on-mount progress, are denied; only test authentication is separate. Login fields receive
synthetic local values for axe measurement; no form is submitted.
Every visible content card must change both effective background and foreground.
Transient status/alert notices are excluded from paired content samples; axe
still audits the full dark document. Every contrast violation fails; incomplete
axe findings are retained separately for manual review.
Screenshots reuse the shared identity masking helper. Run regression checks with
`node --test ops/qa/content-theme.test.cjs`.

Header evidence in the content-theme gate now checks the loaded logo, responsive
navigation, enabled theme choices and desktop avatar geometry/contrast in all20
cells. It checks the resulting PNG for blank/black-masked header components too.
The black avatar squares in prior evidence were privacy masks, not live UI.
Content-theme captures opt into screenshot-only anonymous avatar silhouettes:
initials and photos are hidden, circular surface and color are retained. The live
DOM is unchanged. Other identity fields retain their existing black masks; the
immutable48-cell baseline keeps its original masking policy. No baseline/policy
is rebound by this change. Local browser regression exercises Latin/Hebrew
initials and a photo at390/1280 in light/dark, requiring identical anonymous PNGs
and restored DOM. Run with the installed Playwright environment:
`NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers node --test ops/qa/header-theme.browser.test.cjs`.

### Selected video lesson contrast regression

The full48 gate observer runs `selected-lesson-theme.cjs` after saving each masked video screenshot. On the synthetic QA learner video course it inspects the visible selected lesson row, hovers that row, then hovers the watch button without activating playback. It checks every visible leaf text span (including duration and status chips) against its rendered background at 4.5:1 and restores the pointer. The existing axe audit still runs for every matrix cell. Run the normal staging full48 gate with its established dedicated learner6 credentials; do not activate playback or change enrollment/progress. Both desktop and mobile, light and dark captures remain in the matrix. The rendered MUI regression fixture additionally checks selected-row focus contrast at 3:1.

Portal navigation: `portal-navigation.cjs` is a standalone read-only check for the
public home, water, systems and manual system pages. It records/comparatively
checks eight existing public routes, clicks menu links, checks exact manual text
and all source URLs, RTL and overflow, and runs axe at 375/390/1280px in both themes.
Set `PORTAL_SOURCE` to the checked-out source root when running the installed copy,
plus `PORTAL_BASE_URL`, `PORTAL_BASELINE`, `PORTAL_SHOTS`, `PORTAL_RESULT`,
`AXE_PATH` and `PLAYWRIGHT_CORE`. Use `--baseline` before deploying. Only set
`PORTAL_NEW_ONLY=1` for local checks without a disposable learner database;
staging verification must compare all existing routes against the baseline.

### Public Course catalog

`course-catalog.cjs` checks `/courses` at375/390/1280 in both themes, decoded
images, public Course card metadata, RTL/overflow, CTA destinations, the water
updates form destination, home-section navigation and axe serious/critical0.
Use `SITE_BASE_URL`, `SITE_SHOTS` (absolute), `PLAYWRIGHT_CORE`,
`PLAYWRIGHT_BROWSERS_PATH` and the established pinned `AXE_PATH`. It permits
read requests only and does not submit forms or activate registration. On owned
loopback fixtures only, `CATALOG_PROOF_TOKEN` can point to a synthetic learner JWT
file to verify catalog→הקורסים שלי→catalog. It never prints that token.
Catalog display is independent of Course publication; hidden/unset entries are
excluded. See `docs/course-catalog.md`. Never run the local Course fixture against staging.

### CMS System article

`system-article.cjs` compares the manual body and its nine source URLs verbatim
at375/1280 and checks overflow. Set `SITE_BASE_URL`, `SITE_SOURCE`, `SITE_SHOTS`,
`PLAYWRIGHT_CORE` and the established browser path. Staging permits reads only.
On an owned loopback proof only, `SYSTEM_ARTICLE_CREDENTIALS` may point to a
synthetic `@example.invalid` admin login JSON. That mode edits the native article
textarea, saves a draft and proves public isolation, publishes and proves the
visible revision, then restores the owned fixture. It never writes to staging.

### Verbatim CMS journey

`journey-cms.cjs` checks `/courses/masa-banishima` at 375/390/1280 in both
 themes: exact raw DOM text, links and accessible labels against a retained
legacy live baseline, zero serious/critical axe issues, overflow, FAQ keyboard
activation and the details anchor. It never writes to staging. Set
`SITE_BASE_URL`, `SITE_SHOTS`, absolute `JOURNEY_BASELINE`, `PLAYWRIGHT_CORE`,
`PLAYWRIGHT_BROWSERS_PATH` and `AXE_PATH`. Capture the legacy baseline before
deployment with `--baseline`; subsequent runs require that file and compare
without whitespace/Unicode normalization. Public guide names are masked in
screenshots. Unit tests independently compare complete rendered legacy/CMS HTML
in all 16 flag branches; the CI-owned DB proof checks native draft/publish and
permissions. No email, registration or protected Course mutations are needed.

### Shared site shell gate

The CHI-9 wrapper explicitly enables public-only shell coverage after enrollment,
content-theme and visual/axe capture, sharing the same outer gate session across
all eight shell shards. No learner3 login or protected course crawl runs in this mode. Direct JS enrollment/visual execution does not require shell coverage. Other fixed staging wrappers keep their existing order.
The standalone broad-crawl VPS CLI reads the root-only `staging-u3-email` / `staging-u3-password` files into
the environment, with explicit `SHELL_TEST_USER_EMAIL` / `SHELL_TEST_USER_PASSWORD` overrides;
the test refuses any staging identity except learner3. The password must be read
from the root-only staging-u3 password file without output. This read-only check
crawls public sitemap/main links and reachable learner pages, exercises internal
header/menu/footer links at 390/1280, checks shell geometry also at 320, and tests
the click-only theme menu and persistence. It blocks mutations, external browser
traffic and hidden course4 routes. `site-shell.json` lists unactivated external
contact links and unrelated broken body links. See `docs/site-shell.md` for the
boundary and fixture details. No course, survey or progress writes are allowed.

Systems domain acceptance: `OUT_DIR=/root/kod-systems3/shots PHASE=after node /srv/ops/qa/site-systems.cjs`
inside an owned staging lock. Use `PHASE=before` for the legacy screenshots.
At 390/1280 it checks shell landmarks and overflow, ordered CMS sections, decoded
images, and real native clicks to the manual guide, water and courses. Writes and
external navigation are blocked. Run the existing all-pages site-shell crawl too.

Article table regression (no database, writes, or external traffic):
`NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers node --test ops/qa/article-tables.browser.test.cjs`.
It renders all 29 immutable articles through the production sanitizer and CSS at
320/390/1280 in light/dark, checks page and reading-column overflow, cell readability,
local table scroll containers, keyboard scrolling, and the shared build meta marker.
Optional `ARTICLE_TABLE_SHOTS=/absolute/path` captures table articles at 390/1280.
CI runs this fixture independently of the application smoke build.

### Masa dark mode and mobile course layout

`NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers node --test ops/qa/masa-layout.browser.test.cjs`

This read-only runner renders the real journey and CMS section components with approved seed copy, without a database or sending. It checks 320/390/1280 in light and dark: dark section/card surfaces, label contrast (4.5:1), chart contrast (3:1), readable mobile dimensions, adjacent CTA prices, FAQ interaction and no page overflow. `MASA_SHOTS` saves 390/1280 full-page captures. The hero retains the original resolution-independent 760×710 SVG, so no raster `srcset` is needed; it now renders at its intrinsic aspect ratio without an opacity mask. CI runs this alongside article table layout checks.

### P3 polish regression

`NODE_PATH=/path/to/playwright/node_modules node --test ops/qa/p3-polish.browser.test.cjs ops/qa/masa-layout.browser.test.cjs` renders the real components against read-only, loopback fixtures at 320/390/1280 in light and dark. It checks active desktop navigation, 12px photo credits, first-use-only home imagery, guest/learner 404 actions, mobile title punctuation, Journey font families and 44px targets. Set `P3_SHOTS` to save 390/1280 component screenshots. Home deduplication is a render-only projection: it keeps the first approved image with its credit and presents later cards with the existing icon/text design, without changing CMS records or the standalone catalog.

### Routed learner 404 regression

`NODE_PATH=/path/to/playwright/node_modules node --test ops/qa/learner-not-found.browser.test.cjs` renders the actual learner `not-found.tsx` boundary selected by catch-all misses such as `/nope-xyz`. It checks the existing learner wording, branded wayfinding, primary gold home action, 12px text, 44px targets and overflow at 320/390/1280 in both themes. Only the await-free PortalFrame async declaration is made synchronous in this loopback fixture, preserving its MUI markup alongside the real theme and header; no auth or data calls run. `P3_SHOTS` saves 390/1280 captures. CI runs this alongside the shared header P3 checks; the global 404 component alone does not cover catch-all misses.

### Article hero 404 + hydration regression

`NODE_PATH=/path/to/playwright/node_modules node --test ops/qa/article-hero-404.browser.test.cjs` server-renders the real `ArticleImage` hero, then hydrates it in a loopback fixture whose image URL returns a real HTTP 404. It asserts the server markup still contains the `<img>`, that hydration replaces it with the existing decorative brand motif (no new copy), and that the 16:9 paper frame, RTL, theme and zero horizontal overflow survive at 390/1280 in light/dark. Only same-origin GETs are allowed; off-origin and write requests are aborted, and no staging, CMS or mail service is contacted. Set `P0_HERO_SHOTS` to save the four full-page screenshots.

## Home article thumbnails

`NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers node --test ops/qa/home-article-thumbnails.browser.test.cjs`

This isolated runner renders the real home ContentPage with CMS fixtures and the
production CSS. It checks populated hero media, absent/unresolved hero fallback,
repeated fallback images, compact 4:3 geometry, RTL placement, article links, and
horizontal overflow at 390/768/1280 in light/dark. All requests are local or fulfilled
with deterministic image fixtures; no database, email, or staging writes occur.
Set `HOME_THUMB_SHOTS` to save six screenshots. PR checks run the same case.

### Midnight Indigo + Cream palette acceptance

The approved palette change targets a feature PR into `develop`; this runner does
not merge, deploy, submit forms, send email, or access an application database.
Run the versioned `midnight-palette.browser.test.cjs` with the existing isolated
Playwright installation and Node 24.22.3:

```bash
NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
PALETTE_REPO=/absolute/repo PALETTE_SHOTS=/absolute/job/shots \
node --test /srv/ops/qa/midnight-palette.browser.test.cjs
```

Install only this reviewed new runner in `/srv/ops/qa` alongside the existing
`browser-launch.cjs` and `visual-baseline-masking.cjs`. Screenshots use the shared
masking helper, including a required email mask on standalone unsubscribe pages. The repository path is explicit when running the installed
copy. Each case checks 390px/1280px, light/dark and RTL, saves a screenshot, and
aborts every network request. It checks actual browser colors for shell/paper
copy, links, water, control boundaries, keyboard focus, marketing FAQ toggling,
and the real standalone unsubscribe renderer without submitting its form.
Complement it with the existing real learner theme, selected lesson, mobile
drawer, header and systemic component browser checks. Historical B2 source
fixtures remain frozen; email content/escaping comparisons allow only the
explicitly approved numeric color substitutions.

### Global footer and minimal breadcrumbs

`BASE_URL=http://127.0.0.1:8876 OUT_DIR=/absolute/evidence PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers node ops/qa/footer-breadcrumbs.cjs`
checks the real locally seeded Home, courses, articles, login, Masa landing and
a discovered article detail at 390px/1280px in light/dark RTL. It requires a single aligned desktop
footer row, centered mobile stack, 44px focusable links, no overflow, no global
breathwork disclaimer, the visible retained Masa disclaimer, no top-level crumbs,
and one parent link on details. Saves top/bottom screenshots and geometry JSON.
Only loopback GET/HEAD requests are allowed; no login or form submission.

Lesson UX regression: `LESSON_UX_REPO=/absolute/reviewed/checkout node /srv/ops/qa/kod-l4-lesson-ux.cjs` runs the versioned actual-component Playwright proof with loopback-only inert provider fixtures. It covers 390/1280 light/dark plus 320/768, 16:9 and 16px media/body geometry, empty bodies, long sidebar independence, zero portal-owned YouTube anchors, mixed video/written prev/next, canonical return, endpoints, drawer dismissal and committed history focus. `LESSON_UX_SHOTS` enables synthetic screenshots and numeric geometry in a job-owned output directory. It does not log in or write live staging progress. Read-only live acceptance must pass the normal staging password gate and verify approved learner6 before course4 navigation; stop if either credential/identity is unavailable. Never bypass the gate or substitute user4. Install only the new entry file after independent review; Playwright stays isolated in this QA package.

## Task98 free enrollment

See [enrollment-e2e.md](./enrollment-e2e.md) for the staging-only shared journey, mandatory CHI9 integration, safety prerequisites and offline fixture command. Review/merge/deploy before any staging execution; do not copy external ops files yet.

### Exact axe prerequisite (QA package only)

Accessibility runners resolve `axe-core/axe.min.js` relative to the QA module
using Node resolution (`NODE_PATH=/srv/ops/qa/node_modules` for repository runs).
They require **exactly 4.14.1**, check the package before use and check
`window.axe.version` in Chromium. Importing unrelated QA helpers does not require
axe. Missing/mismatched installations fail when an audit is requested.
No application manifest or lockfile needs an axe dependency.

For an authorized QA dependency installation, use the existing Node 24.22.3
and npm, fetch the exact registry metadata and verify the downloaded tarball's
SHA-512 against `dist.integrity` **before installing it**:

```sh
set -eu
export PATH=/srv/codex/toolchains/node-v24.22.3-linux-x64/bin:$PATH
axe_tmp=$(mktemp -d "${TMPDIR:?job TMPDIR required}/axe-4.14.1-XXXXXX")
npm view axe-core@4.14.1 dist --json --registry=https://registry.npmjs.org > "$axe_tmp/dist.json"
npm pack axe-core@4.14.1 --ignore-scripts --registry=https://registry.npmjs.org --pack-destination "$axe_tmp"
node --input-type=commonjs - "$axe_tmp" <<'JS'
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const dir = process.argv[2]
const dist = JSON.parse(fs.readFileSync(path.join(dir, 'dist.json'), 'utf8'))
const tarball = fs.readFileSync(path.join(dir, 'axe-core-4.14.1.tgz'))
const actual = 'sha512-' + createHash('sha512').update(tarball).digest('base64')
if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(dist.integrity) || actual !== dist.integrity) {
  throw Error('axe-integrity-refused')
}
console.log('axe-integrity-verified')
JS
# Run only if verification above succeeded.
npm install --prefix /srv/ops/qa --no-save --package-lock=false --ignore-scripts "$axe_tmp/axe-core-4.14.1.tgz"
NODE_PATH=/srv/ops/qa/node_modules node -e "if(require('axe-core/package.json').version!=='4.14.1')throw Error('axe-version-mismatch')"
```

Stop on any command failure; never install an unverified tarball. These are
operator instructions, not steps performed by the Task98 writer. Keep existing
QA package metadata, browsers and application dependencies intact.


### Task98 runner session contract

`chi9-post-deploy-gate.cjs` creates one `runner-session.cjs` owner per run.
Before any login: three consecutive fast (<=10s) public `/healthz` 2xx/3xx samples
across >=60s, 30s spacing, 60s request timeout, ten samples maximum; bad/slow samples
reset the window. A 360000ms wall deadline aborts in-flight requests and bounds delays. Reports always include safe readiness sample status/elapsed times and actual gate/admin POST attempts, including failed fetches and early returns. No credentials in warmup. Then one validated outer gate login,
shared across enrollment, all 20 content-theme contexts, all 48 visual/axe cells
and optional public-only eight-shard shell coverage (enabled by the shell wrapper). Only visual admin contexts receive admin cookies.
A dedicated admin login from the existing protected file is reused by enrollment
API reads and all four visual admin contexts. Only 401 permits one single-flight
refresh; total admin login attempts <=2 including failures, with no retries on
403/429 or network failures. Existing learner6/learner3 read-only logins remain
separate. Enrollment alone creates one fresh `example.invalid` learner and keeps
all 16 screenshots and exact-once/progress assertions. The standalone Google
registration helper remains exported but is absent from the full live gate.
See [enrollment-e2e.md](enrollment-e2e.md) for deployment and offline evidence.

### Task114 fix3 no-headline regression

See [task114-fix3.md](task114-fix3.md). Run
`node ops/qa/task114-fix3-run-local.cjs` with job-owned TMPDIR/TASK114_SHOTS via
systemd and Node 24.22.3. Disposable loopback only; old-schema PostgreSQL regression,
real Next Masa empty/error states, and isolated actual-page Water origin/develop
BEFORE/AFTER markup and screenshot-hash equality at 390/1280 light/dark.

Content-theme discovers the released written unit from course 4's lesson links,
then requires its exact route and rich text (video units use buttons and canonical
`?lesson=` URLs). At mobile widths it checks the drawer's theme radios and closes
the drawer before sampling content. The closed mobile header checks navigation;
desktop-only account/theme pixels are checked at desktop widths. The local
`content-theme.browser.test.cjs` regression requires the installed QA Playwright
and browser bundle, and makes no service requests.
