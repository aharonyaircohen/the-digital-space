# Shared public and learner shell

Both non-admin root layouts render `SiteShell` inside `LearnerTheme`. Page frames own only body layout. The shell reads the published primary menu, baseline-visible course titles and current learner identity; it renders one SiteHeader, breadcrumbs and SiteFooter. All header containers use MUI `lg`, with a fixed 76px single row. Public menu links appear in the header on desktop and a hamburger menu on smaller screens. Header actions use icons with existing accessible labels and tooltips. The logo always points to `/`.

Breadcrumb ancestor labels reuse menu/catalog/learner titles. The current label reuses the rendered h1 and updates when streamed page content arrives. New fallback strings: `דף הבית`, `קורסים`, `מסע בנשימה` (explicitly authorized in the brief).

The header theme control is a click-only popover: toggle click, click away and Escape close it. The three existing choices retain the existing cookie/localStorage persistence. The older radio picker remains available for non-header callers.

`ops/qa/site-shell.cjs` runs from both fixed staging gate wrappers. Supply `BASE_URL` and `OUT_DIR`. The VPS CLI loads learner3 credentials into the environment from root-owned mode-0600 `/root/.secrets/staging-u3-email` and `/root/.secrets/staging-u3-password`; explicit `SHELL_TEST_USER_EMAIL` / `SHELL_TEST_USER_PASSWORD` environment overrides are supported. The staging identity must be learner3. Read the root-only password file into the environment; never put credentials in command arguments or logs. On VPS use `NODE_PATH=/srv/ops/qa/node_modules` and `PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers`.

The bounded read-only crawler discovers public pages from the sitemap and page links, and learner lessons/surveys from reachable links. It tests geometry at 320/390/1280, inventories and activates every header/menu/footer link occurrence on every page at 390/1280. Native Control-clicks open a destination tab, preserving the source page; the gate verifies the requested navigation, successful final response and shell, allows internal redirects and lesson-query canonicalization, then closes the tab. Learner links must remain authenticated. Only destination HTTP reads are cached per identity and complete URL; clicks are never reused. It blocks mutations, external browser traffic, and all course4 learner paths. Contact/external footer destinations are inventoried without activation because messaging schemes can compose messages; these are explicitly unverified in the report. Existing broken body links are reported separately without changing content. The JSON report records every visited page/link, shell failure, blocked write and excluded target. The test stops within nine minutes and fails on incomplete execution.

A loopback-only disposable fixture is provided in `tests/shell-preview-fixture.ts`. It refuses nonlocal environments and nonempty databases. It never uses staging data.

Legacy public preview links now target `/courses/masa-banishima`. The proxy returns
308 to `/courses` for `/courses/dmama-haya` before environment gates, preserving query strings;
private learner previews stay unchanged. Regression: `tests/legacy-course-redirect.test.mjs`
and read-only staging check `BASE_URL=https://course-hub-private-preview.onrender.com node ops/qa/legacy-course-redirect.cjs`.


The CLI runs eight bounded read-only browser shards concurrently (no builds).
Each shard discovers the complete page graph but activates only its deterministic
source-page/identity partition. The parent refuses a missing or failed shard,
requires a capture for every discovered successful page, compares header geometry
across shards and treats broken body links as failures. Each child retains the
nine-minute limit; the fixed wrapper still has its ten-minute timeout. Per-shard
and combined JSON evidence are retained in the output directory.

Round 5 regression checks run the real header at 320/390/1280 in signed-out,
signed-in and publicPreview states. Outside dismissal clicks the inert viewport
corner, which cannot be covered by the theme popper; clicking near the top of
main can hit the menu instead. Redirect activation tests cover 308s, lesson-query
canonicalization, failed destinations and accidental learner login redirects.

The legacy redirect QA accepts relative or absolute Location values, resolves
against the request URL, follows same-origin redirects with a bounded loop guard,
and requires a final 200 for GET and HEAD. Offline regression:
`node --test tests/redirect-gate.test.mjs`.

Header shell snapshots now reject undecoded or broken logo images. The real
header fixture serves the actual SVG and decodes it at 320/390/1280 in public,
signed-in and publicPreview states. After confirming staging stability, run
`BASE_URL=https://course-hub-private-preview.onrender.com OUT_DIR=<shots> node ops/qa/home-header-logo.cjs`
for fresh browser home logo checks at 320/390 and masked header crops. No text or
content changes are required by these checks.

The shared mobile header uses the existing RTL MUI Drawer pattern (logical left
anchors to the physical right), sized to min(86vw, 360px). MUI owns the modal
focus trap, Escape/backdrop dismissal, focus restoration and compensated body
scroll lock. A visible close icon reuses `סגירת תפריט` from MobileLearnerNav; no
new Hebrew copy. Main links are separated by dividers; learner links and the
existing logout action are grouped below a separate divider. The longest matching
primary route receives aria-current. Navigation and desktop breakpoint changes
release the drawer, with breakpoint focus moved to a visible header destination.
Motion lasts 250ms or zero with reduced motion. Theme stays in the header.

Regression: `NODE_PATH=/srv/ops/qa/node_modules node --test ops/qa/mobile-drawer.browser.test.cjs ops/qa/shared-header.browser.test.cjs`
with Playwright's browser path and TMPDIR configured. The VPS entrypoint is
`/srv/ops/qa/kod-vq1-mobile-drawer.cjs`.
