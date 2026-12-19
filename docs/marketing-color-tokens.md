# Marketing color migration (CHI9)

PR 1 migrates only hero gradient, heading/name, questions, supporting copy, art border and mask. Definitions live in `app/tokens.css`: `--marketing-hero-*` defaults are dark; `[data-light]` supplies explicit light mappings. Shared shell names keep their contracts. Hero gradient ends use paper in light, but retain their own dark colors. Heading and questions map to green/ink-muted only in light. The translucent art border and opaque mask are constant in both themes; black is mask opacity, not text ink. Global `h1 em` remains unchanged outside the hero.

`tests/marketing-color-allowlist.json` records remaining literal declarations with occurrence limits. Each subsequent surface migration removes its entries; never add or widen an entry. `npm run test:unit` rejects new declarations or duplicated occurrences, including new uses of already allowed colors. Only token files may introduce color definitions. The ratchet traverses CSS declarations with the app’s existing Stylis parser, retaining conditional/selector context and decoding CSS escapes before detection, and covers hex, named colors, RGB/HSL and modern color functions (including nested literals in gradients/mixes). Contextual `transparent`/`currentColor`, CSS-wide keywords and semantic variable references are permitted. Deferred surfaces and learner/MUI palette remain outside this PR's migration.

Local Chromium proof: `NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers node ops/qa/chi9-hero-colors.cjs <base-tokens.css> <base-design.css> <repo-root> <output-dir>`. Use the base commit's files as the first two arguments. This synthetic RTL fixture compares exact computed colors, gradients, mask, alpha border, geometry and PNGs at 390/1280 in light/dark, including a live theme switch. It makes no network requests and contains no identities. It supplements the existing actual-page baseline; marketing actual-page screenshots remain an explicit privacy gap from step 1. Run existing visual-baseline/keyboard QA in later authorized staging phases; do not claim those gaps covered by the fixture.

PR 2 migrates evidence table borders/footnote and previous-results surfaces, heading, labels, copy, chart tones/track/value/legend/divider and source links/hover. `--marketing-evidence-*` and `--marketing-results-*` have explicit default-dark and light mappings. Evidence copy stays pale in both themes, independently of hero copy. Results group surface/border and section surface have distinct light mappings from shell paper roles; other results colors stay constant. Intro/source copy share a role; chart `--result-tone` remains the inherited alias used by SVG fills and legend markers. Existing shared `[data-light] .label`/`.pin` rules continue to override results label/pin defaults by source order and specificity.

The same browser runner accepts an optional fifth argument `ops/qa/chi9-results-fixture.html` for the evidence/results fixture. Run with the PR base CSS files at 390/1280 in both themes; it compares all computed colors, borders, shadows, geometry and PNG bytes, link hover, keyboard focus and live theme switching. JSON snapshots and PNGs are synthetic only. Existing hero coverage is retained. The raw-color allowlist shrinks by the 26 migrated declarations; it gains no allowances.

QA entrypoint (also installed under `/srv/ops/qa/chi9-tokens-colors.sh`): `bash ops/qa/chi9-tokens-colors.sh <base-tokens.css> <base-design.css> <repo-root> <output-dir>`. It holds the packaging lock, respects the backup exclusion window and runs both fixtures with the existing QA Playwright dependencies. It writes `browser.status`; each browser closes in `finally`. No listener, login or staging request is involved.

PR 3 migrates practice stage/background/border, swatch SVG currentColor/circle fill, and the shared practice/guide/FAQ plus global light label/pin rules. `--marketing-paper-label`/`--marketing-paper-pin` express the shared paper-section marker roles; results-pin remains separate despite equal current values. `--marketing-practice-*` preserves the stage's dark surface and light paper mapping, constant border/art/accent, SVG opacity and currentColor inheritance. Both theme maps are explicit. Existing selectors and their source order/specificity remain intact, including global light overrides of results markers.

The allowlist shrinks by eight declarations. The QA entrypoint additionally runs `chi9-practice-fixture.html` through the same comparator: stage, SVG paths/circle, shared guide/FAQ/results/generic labels and pins at both widths/themes, live theme switching, hover and keyboard focus. Exact computed values/geometry/PNG equality is supplementary synthetic evidence; the actual-page privacy gap remains.

Cycle 4 moves journey gradient/heading/copy/footnote and ribbon stroke/marker/number colors to independent semantic roles with explicit dark/light mappings. Light gradient middle/end alias the paper surface; light heading aliases green as before. Ribbon active stroke remains its own #f4c37d in both themes, distinct from shell gold. Marker stroke still inherits night/paper, with SVG geometry, animation and cascade unchanged. Separate copy/footnote/number roles preserve their different dark mappings despite identical light colors.

The offline entrypoint also compares a synthetic journey/ribbon fixture at both widths/themes, including SVG strokes/fills, numbered ribbon, footnote specificity, link hover/focus and live theme switching. Exact computed values/geometry/PNG comparisons supplement the unresolved actual-page privacy gap.

Cycle 5: guide surface/note/marker border/marker ink and FAQ surface/divider/answer roles have explicit identical default and light mappings. Their paper palettes are independent of shell paper and other sections. FAQ list top/end borders share the divider role. Existing paper labels/pins/heading accents remain unchanged.

The offline guide/FAQ fixture compares both native details states, keyboard activation, summary indicators, answer text and guide markers at 390/1280 in both themes alongside existing hover/focus/theme switching checks. Actual-page screenshot privacy gap remains; synthetic evidence does not claim full-page coverage.

Cycle 6: details gradient/heading/copy/status, sharing field/status/action/WhatsApp/hover and footer surface/copy/backtop have explicit default/light mappings. Equal values across sections remain independent roles. The existing light share-field, status and action-border variable overrides keep their selector precedence; the corresponding light token mappings use those same established paper/ink/border roles. Gradient positions, repeated WhatsApp border/fill, SVG currentColor and hover specificity are unchanged.

Offline details/share/footer QA compares input focus, action hover/focus, SVG currentColor, footer/backtop and live theme switching at 390/1280 in both themes, with all prior fixtures retained. Actual-page screenshot privacy gap remains; synthetic evidence does not establish full-page coverage.

Cycle 7: remaining navigation, global heading emphasis, actions, focus and consent/error literals move to explicit default/light marketing roles; the design allowlist is now empty. Navigation container copy and mobile link copy are independent because only the mobile rule is remapped in light mode. Global heading emphasis remains constant outside the hero. Marketing and shell line alphas are both .22 but remain independent roles; global focus remains #b06a3d in both themes and hero/details overrides keep precedence. Primary and welcome actions share the same action ink/hover role. Consent light-only declarations retain their positions; consent.css still loads after design.css and keeps its existing overrides.

Offline chrome/state QA runs the same fixture with design.css alone and with consent.css appended in production order. It covers navigation, primary/secondary/welcome actions, error/lead, input/checkbox keyboard focus, checked/disabled controls, SVG currentColor, hover and live theme switching at 390/1280 dark/light. Actual-page screenshot privacy gap remains; synthetic evidence does not establish full-page coverage.

## Learner artwork

`--learner-ripple-*` owns the course-card CSS ripple; `--learner-stillness-*` owns the matching public and synthetic preview SVG palette. `--learner-video-placeholder` independently owns the player backdrop. All have explicit identical default/light mappings; shell colors do not define artwork semantics. Gradient positions, alpha hex, SVG stop opacity and stroke opacity stay at their consumer declarations. The empty-allowlist guard covers all four migrated files. Offline QA renders these actual components with synthetic copy; no video is mounted in a live app or played.

The learner guard parses TS/TSX string and template values with the existing TypeScript dependency and uses the shared CSS raw-color detector, including named/modern/escaped colors. Comments, identifiers, contextual keywords and SVG paint-server URLs do not count as color literals.

## Learner controls and fallbacks

`--learner-*-fallback` roles retain the original last-resort colors behind `--tds-*` and local paper overrides; they do not establish new tds defaults. Both root and light mappings are explicit and identical. The paper fallback stays independent of `--focus-on-paper` so an absent override keeps its original value. Synthetic watch gradient and translucent ring roles retain their exact alpha. The shared component guard covers all five consumers with an empty allowlist. Offline SSR fixtures exercise controls with default, absent and local tds overrides at both widths/themes; hydration and actual-page privacy gaps remain explicit.

Fixture-only enabling restores MUI disabled buttons to normal tab order after initial disabled snapshots. The comparator requires keyboard traversal to visit every visible enabled fixture button in every override variant, including responsive navigation at both widths; radio groups retain native tab behavior.


## MUI compatibility palette

`app/learner-mui-tokens.ts` owns the numeric MUI seeds formerly inline in
`learner-theme.tsx`. MUI performs color arithmetic and generates channels,
implicit shades and component colors from these inputs; passing CSS `var()`
strings to `createTheme` would change that contract. The adapter works during
SSR without reading the DOM. Its deliberately small, explicit light/dark maps
are checked against CSS roles by `tests/learner-mui-tokens.test.mjs`. It also
compares the complete generated CSS and serializable palette with independent
pre-migration inputs, including MUI's defaults and omitted shades.

| MUI seed | Semantic CSS role |
|---|---|
| primary.main | --learner-mui-primary (gold dark / terra light) |
| primary.contrastText | --learner-mui-on-primary (on-gold dark / warm cream light) |
| dark primary.dark override | --learner-mui-primary-dark (fixed dark-only seed; light derives its shade) |
| background.default / paper | --night / --paper |
| text.primary / secondary | --on-night / --on-night-muted |
| divider | --line |
| error.main | --learner-mui-error (warm error dark / terra light) |

Existing paper/text/divider roles match both theme mappings. The primary,
on-primary and error roles differ from the shell's accent remapping and need
separate semantic roles. All four compatibility roles declare both CSS scheme
mappings; the fixed primary-dark seed is consumed only by MUI's dark palette.
Paper component overrides, color-scheme selector, persistence, generated channels
and all existing token names are unchanged. Numeric literals are permitted only
in token owners; the empty-allowlist component guard now covers all public landing and learner
TS/TSX files (77 at migration), including learner-theme and future additions.

Offline QA entrypoint: `/srv/ops/qa/chi9-learner-palette-colors.sh` delegates to the
versioned script. It renders actual LearnerTheme with synthetic MUI controls and
palette swatches, compares exact screenshots/computed colors/geometry at 390 and
1280 in both themes, and compares hover, keyboard focus and live theme attribute
switching. Only Next's SSR cache wrapper is replaced by an identity wrapper so
Emotion can emit styles outside the Next renderer. Effects and hydration do not
run; theme-control click/persistence behavior is covered by the existing unit
fixtures, not this screenshot check. Actual-page privacy coverage remains open.

## Payload custom admin

The custom admin palette has a separate Payload-scoped owner and shares the
component AST ratchet. See [admin token ownership and offline QA](admin-color-tokens.md).
It does not import this page's marketing/root token stylesheet.

## Dark shell tuning

Explicit `[data-dark]` roles set the approved Cosmic Amethyst shell to `#090c1c`,
`#171638` and `#060713`; lilac text and gold links/focus remain readable. The
numeric MUI background seed follows the effective dark CSS mapping. Root defaults
now match the explicit dark shell for standalone email embedding; the light
declaration reference and every light MUI seed are fixed independently in tests.
Paper reading surfaces and illustration palettes retain their existing roles in
indigo/amethyst; no consumer override is needed.
