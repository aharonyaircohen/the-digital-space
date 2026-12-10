# Custom admin color tokens (CHI-9 b1)

`app/(payload)/admin/admin-color-tokens.css` owns the theme roles of
custom admin components. The Payload layout imports it after Payload's CSS.
Its two explicit mappings use `html[data-theme="light"]` and
`html[data-theme="dark"]`, Payload's own theme attribute. Light preserves every
original paint. Dark uses muted cream, warm error, gold warning/action and a green
border; heartbeat alerts use cream on a near-black warm surface. HTML email
iframes remain white; plain-text previews use a dark backing so inherited Payload
text stays readable. There are no marketing imports or Payload shell overrides.
The unauthorized page's actual learner LogoutButton has no LearnerTheme provider:
MUI blue text fails on Payload's dark surface. A scoped `.MuiButton-text.MuiButton-colorPrimary`
consumer maps only MUI's `--variant-textColor` to `--admin-action`; disabled,
hover/focus behavior and geometry remain library-owned.

| Role | Consumers |
| --- | --- |
| border | Copy/suppression sections, copy table headers, mobile unpaid rows, preview frames/details |
| muted | Preview metadata and unsaved-template notice |
| error | Course preview error and heartbeat alert border |
| alert-surface / alert-ink | Heartbeat stale and failed-check banners |
| preview-surface / preview-text-surface | HTML frame and plain-text preview |
| email-warning | Sender configuration warnings |
| content-error | Template content problems |
| consent-warning | Missing/unknown consent cell |
| action | MUI text-primary logout in the unauthorized dark shell |

Light warnings retain their distinct original paints. Dark warning and error aliases share semantic definitions. This
migration changes 24 occurrences across seven files and changes no behavior.
Email rendering and standalone unsubscribe colors are separate work.

`tests/admin-color-tokens.test.mjs` compares every migrated paint, in source
order, against an independent transcription of base `3c86fa0`. It also checks
explicit theme scope, import isolation, independent light paints and dark contrast. The empty allowance
covers every TS/TSX file recursively under the custom admin component tree,
including future files. It shares the existing TypeScript AST parser and CSS
color detector with the public/learner ratchet; no allowances were added.

Offline browser QA renders and mounts the actual components with synthetic
Payload context hooks and an anchor replacement for Next Link. It uses real
React state/effects, component markup, event handlers, email renderer and the
installed Payload stylesheet. Only local synthetic fetch responses exist; the
browser context aborts and fails on every network request. No send, confirmation,
copy execution, suppression mutation, or payment action is activated.

Run `bash ops/qa/chi9-admin-colors.sh <repo> <base-source-directory> <output>`.
The base directory must contain the seven paths listed by
`ops/qa/chi9-admin-fixture.cjs`, extracted from the base SHA. The runner verifies their hashes with local
`git show` before compiling either variant and saves the hashes with results. Shared imports are
resolved from the current checkout; this scoped migration leaves them unchanged.
The entrypoint uses `/srv/ops/qa` Playwright and browsers, the existing sanitizer,
packaging lock, backup exclusion window and shared stable-raster launch options.
Do not wrap it in another packaging lock. The parent installs the versioned QA
files and runs the live matrix separately.

At 390/1280, light computed colors, geometry and PNG hashes must match base.
Dark geometry, control state and request behavior must match; intentional paint
changes are captured separately. Computed foreground/backdrop ratios for status
text, plain preview and the actual LogoutButton must reach 4.5:1 in initial,
open preview, keyboard and failed-request states. Set
`CHI9_REQUIRE_BASE_CONTRAST=1` to demonstrate the base dark contrast regression.
Coverage includes both heartbeat branches, sender/content/consent warnings,
muted metadata/unsaved notice, white frames, plain-text surface, every migrated
border, invalid copy dates, disabled copy/send/suppression controls, and denied
or disabled admin views. Focus/hover are also compared for enabled controls.
Captures wait for each actual iframe srcDoc document and its fonts.
Each state writes base/after PNGs and JSON; `results.json` and `browser.status`
record outcomes. This local synthetic fixture supplements the installed live
visual matrix; it does not replace actual-page staging QA or fresh review.

The added actual LogoutButton uses MUI ripple decoration with timer-driven DOM
lifetimes. Computed-node parity omits only that decorative subtree; the button's
colors/state/rectangle and full screenshots remain checked. No axe rule or
application node is changed, and the final live axe audit includes the full DOM.
