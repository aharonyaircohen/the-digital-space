# Custom admin color tokens (CHI-9 b1)

`app/(payload)/admin/admin-color-tokens.css` owns the fixed authored colors of
custom admin components. The Payload layout imports it after Payload's CSS.
Its single rule matches only `html[data-theme="light"]` and
`html[data-theme="dark"]`, Payload's own theme attribute. Both schemes use the
same original values. It defines only `--admin-*` custom properties: no marketing
imports, root defaults, `color-scheme`, or overrides of Payload variables.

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

The warning roles retain their distinct original colors. Equal paints share a
single definition; no theme duplication is needed for this fixed palette. This
migration changes 24 occurrences across seven files and changes no behavior.
Email rendering and standalone unsubscribe colors are separate work.

`tests/admin-color-tokens.test.mjs` compares every migrated paint, in source
order, against an independent transcription of base `3c86fa0`. It also checks
scope, import isolation, and unique literal definitions. The empty allowance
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

At 390/1280 in light/dark, exact computed colors, geometry and PNG hashes must
match base for initial, open preview, keyboard focus and failed-request states.
Coverage includes both heartbeat branches, sender/content/consent warnings,
muted metadata/unsaved notice, white frames, plain-text surface, every migrated
border, invalid copy dates, disabled copy/send/suppression controls, and denied
or disabled admin views. Focus/hover are also compared for enabled controls.
Captures wait for each actual iframe srcDoc document and its fonts.
Each state writes base/after PNGs and JSON; `results.json` and `browser.status`
record outcomes. This local synthetic fixture supplements the installed live
visual matrix; it does not replace actual-page staging QA or fresh review.
