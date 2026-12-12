# Theme (sitewide learner-facing)

## Default and precedence

- Default is **unconditional**: first visit follows OS preference (`prefers-color-scheme`) with **no stored choice**.
- Explicit choices are `system | light | dark` (canonical raw tokens).
- Persistence: cookie `tdspace-theme` (SameSite=Lax, Path=/, 1 year; `Secure` on HTTPS) and legacy localStorage key `tdspace-preview-theme` are kept in sync.
- Precedence: **cookie is authoritative**. Missing/invalid cookie falls back to a valid legacy localStorage value (migration), then syncs both stores to the same canonical raw token.
- `system` (or no choice) follows OS changes at runtime; explicit `light`/`dark` do not.

## Prepaint / coverage

- Shared inline prepaint script: `app/_theme/persistence.ts` (`themePrePaintScript`), rendered by `app/_theme/theme-init-script.tsx`.
- Non-landing learner root (`app/(learner)/layout.tsx`) and landing root (`app/(landing)/layout.tsx`) render `<ThemeInitScript />` in `<head>` before `<body>`.
- Global roots (`app/global-not-found.tsx`, `app/global-error.tsx`) also own full `<html>` and prepaint in head before body; `global-error` renders the same `LearnerThemeControl` alongside the retry action.
- Raw unsubscribe HTML embeds the same prepaint script before styles.
- Remaining route gates / not-found boundaries return themed 404s through the themed global roots.
- **Payload admin is explicitly out of scope** (no admin theme contract change).

## Visual contract

- Dark/light remap the night-frame tokens; warm paper surfaces/cards intentionally stay cream (`--paper`) in dark mode with ink contrast (`--ink` / `--ink-muted`) for readability. This is intentional, not a missing dark card theme.

## Behavior boundaries

- No email/auth/behavior/copy/course/survey text/env changes. Theme control is the same shared radiogroup (`role="radiogroup"`, `aria-label="ערכת צבעים"`) with stable machine-readable mode values (`system|light|dark`).

## Checks

Unit (existing contract tests, run by CI `npm run test:unit`):
- `tests/theme-root-contract.test.mjs` (prepaint in roots/unsubscribe, global-error control/forbidden copy guard)
- `tests/theme-persistence.test.mjs`

CI HTTP smoke (real rendered route, invoked by existing `tests/smoke.mjs` / `tests/run-local.sh` path used by PR checks):
```bash
# runs inside tests/run-local.sh after server is up (PROOF_BASE_URL provided)
node tests/smoke.mjs
```
The HTTP smoke fetches a non-landing route (`/login`) from the loopback server, verifies prepaint script in head before body, radiogroup markup, same-origin token CSS, then executes the extracted inline script in a node:vm sandbox (cookie-authoritative-over-legacy and OS fallback cases). It compares the inline head script to the actual exported `themePrePaintScript` from `app/_theme/persistence.ts` (no source reconstruction). No browser, no secrets.

Local Playwright browser smoke (self-contained, no dependency added to repo, no credentials/data):
```bash
THEME_BASE_URL=http://127.0.0.1:8957 \
PLAYWRIGHT_CORE=/srv/ops/qa/node_modules/playwright-core \
PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers \
node tests/theme-sitewide-browser.mjs
# optional: SCREENSHOT_DIR=/tmp/opencode/theme-shots
```
Uses only the supplied loopback URL (default is `http://127.0.0.1:3100` if you prefer that free local port). Covers OS light/dark no-choice, dark radio choice + both stores, full navigation from actual course landing (`/courses/masa-banishima`) to `/login` with persistence, reload persistence, explicit system follows OS changes, legacy localStorage migration, dark prepaint at first frame (requestAnimationFrame) and at DOMContentLoaded with Next `.js` bundles blocked but CSS/fonts allowed (OS light + dark cookie), real keyboard Tab/Shift+Tab re-entry with `:focus-visible` outline width >= 2px plus roving tabindex and RTL arrows/Home/End at 390/1280, and themed unmatched 404. Uses only the supplied loopback URL.

## QA runner

Repository source is `ops/qa/post-deploy-qa.cjs` + `ops/qa/README.md`. Installing the updated runner/README into the existing `/srv/ops/qa` after merge is required (see README); this repo task does not touch the installed VPS copy. The old runner `selectOption` on the removed native select is incompatible with the radiogroup UI.

Installed-runner acceptance case (`ops/qa/q2-theme-toggle.cjs`, signed-out and read-only; no login, writes, or form submission):

```bash
MODE=theme-toggle Q2_ONLY=theme-toggle /srv/ops/qa/post-deploy-qa staging
```

Isolated mode runs only this case at 390x844 and 1280x800 and exits with its result before the other QA cases; a normal staging run also includes it, and prod records a staging-only skip. It covers OS defaults and live tracking, explicit opposite-OS persistence across landing→login navigation and reload, cookie-over-quoted-legacy migration, explicit-system tracking, continuous first-paint sampling (every animation frame through confirmed hydration is evaluated on every claimed normal document — fresh default, explicit-choice landing navigation, login return, main reload, and both legacy initial and reload documents, each with its own paint store and no reseeding of the persisted choice — so a transient wrong-theme frame on any of those documents fails; the Next-JS-blocked context keeps CSS/fonts, explicitly waits for frame evidence, and keeps its separate `final` endpoint), and real keyboard Tab/Shift+Tab, RTL arrows/Home/End and Enter/Space activation with focus-ring visibility/contrast (ring alpha is composited over its surface before measuring, so transparent/faint rings cannot pass as opaque). Continuous paint capture is bounded (1200 continuous frames, plus one reserved final sample): hitting the cap marks the evidence truncated and fails closed even if the final theme is correct, the final sample is recorded and checked even at the cap, the normal run requires the `hydrated` endpoint and the blocked-JS context requires its `final` endpoint. Screenshots are persisted only as validated masked bytes via `captureMaskedScreenshot` from `visual-baseline-masking.cjs`; a masking failure fails closed and writes nothing. Only the exact staging origin or an HTTP loopback is allowed. Offline coverage: `tests/theme-toggle-polish.test.mjs` and `tests/theme-qa-runner-contract.test.mjs` (run by `npm run test:unit`; the latter also invokes `node --test ops/qa/q2-theme-toggle.test.cjs`).
