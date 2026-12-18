# Visual alignment plan: polish the existing identity

Scope: small visible polish plus clean token/CSS/component foundations. **No redesign**,
new palette, new tone, new page structure, new photography or rewritten Hebrew copy.
The binding contract is [DESIGN-SPEC.md](DESIGN-SPEC.md). Implementation is phased on
feature branches into `develop`, with independent review; this PR changes docs only.

## Audit result and confidence

On 18 December 2026 the read-only staging audit covered `/`, `/articles`,
`/articles/5008`, `/courses` and `/systems`, at 390×844 and 1280×900 in explicit
light/dark. The first pass encountered Render HTTP 503 loading documents. A later
read-only probe succeeded; no deploy or service change was initiated. The final
matrix rendered **20/20 HTTP 200 website cells**, all RTL and correctly resolved
light/dark, attesting `x-build-sha: 486e85cd32c89032c07ff6527627dc0022d10c00`.
The source baseline is the same `develop` commit.

The audit found a real image-delivery failure plus compact-card rhythm and table
presentation opportunities, detailed below. No page-level horizontal overflow or
sub-44px visible actionable targets appeared in the matrix. Focused checks on home
and article 5008 in both widths/themes also found no visible text below 12px or
undersized effective targets. This does not claim exhaustive accessibility/contrast
certification, signed-in coverage or a clean product sign-off: the failed image is
visible audit debt and prevents a fully decoded-image visual acceptance.

All browser work was signed-out and read-only, with fresh contexts, real local/remote
fonts, lazy-image scrolling and masked screenshots. The final runner allows same-origin
GET/HEAD and the existing Unsplash image host; mutations and other origins are blocked.
Image decode errors are recorded and the broken layout is captured instead of hidden.
Each run acquired `/srv/codex/staging.lock` exclusively with PID/job/UUID and released
only its matching inode/token in an exit/signal trap. Navigations were ≥3.1 seconds
apart. No 502 occurred; the runner includes the prescribed 60-second waits and up to
three retries for 502. No login, submit, playback, external contact or deployment.

Evidence lives outside Git in `/srv/codex/projects/kod-design-spec-work/`:

| Artifact | Meaning |
| --- | --- |
| `audit.json`, `audit-status.json`, `audit-run.log` | Final 20 website cells: HTTP, requested/resolved scheme, RTL, build SHA and DOM/CSS measurements |
| `shots/home-390-light.png` and matching route/width/theme names | Twenty final full-page website captures, including the observed broken-image state |
| `detail-audit.json`, `detail-status.json`, `shots/detail-*.png` | Eight focused home/article cells: actual HTTP 500 media response, real card insets/margins, table scroll/focus, typography/targets and focused section captures |
| `shots/nav-390-light.png`, `shots/nav-390-dark.png` | Live mobile navigation captures |
| `initial-audit.json`, `initial-audit-status.json`, `shots/initial-*.png` | Initial 503 hosting evidence, explicitly not website baselines |
| `source-dom-measurements.json`, `shots/fixture-css-*.png` | Four isolated production-CSS fixture cells, separately labelled |
| `css-source-findings.json`, `rules-change.diff` | Recomputed theme duplication; append-only four-role rule change outside the repository |

## Findings and traceability

| ID | Concrete evidence / observation | Impact and confidence |
| --- | --- | --- |
| L1 — missing article art | The same-origin `/admin/api/site-article-media/file/aca-kabbalah-5008.png` returns **HTTP 500** in focused home/article captures. `naturalWidth=0`. At 390px it leaves a 96×72px broken thumbnail in the first homepage article card and a 350×197px empty/broken paper hero on article 5008. At 1280px the hero frame is 1200×675px. Present in both themes and widths. | Confirmed live defect. The small missing thumbnail makes the mobile feed look unfinished; the desktop hero creates a much larger empty block. Restore the approved asset/delivery path, not a replacement visual identity. Screens: `home-390-light`, `articles-5008-390-dark`, `articles-5008-1280-light`. |
| L2 — compact article rhythm | Live home cards at 390px: 350px card, 16px inset/gap, 96×72px thumb, 204px copy column, 20px/24px two-line title. Metadata keeps generic `.site-card p` bottom margin **26px**; action repeats the full title and is **66px** tall with 16px top padding. Total card height **207px**. The first desktop card is also 207px high, with a 238px copy column. | Confirmed geometry and a polish opportunity, not clipped content or a failed target. A small preview carries a disproportionately tall action/metadata stack and repeated text. Give the compact variant its own consistent spacing contract; preserve approved copy and full labels. Screens: `detail-home-articles-390-light`, `detail-home-articles-1280-dark`. |
| L3 — dense table discovery | Live article 5008 at 390px: **1326px** table inside a **350px** scroll region, with **978px** internal scroll extent (wrapper border explains the difference). First header about 173px, other columns 384px. Region is labelled, focusable and keyboard-scrollable: ArrowLeft changes scrollLeft **0 → −40** while retaining focus. Desktop still has 288px local scroll extent. | Working containment, not page overflow. At mobile only the first column and part of the second are initially visible. Refine the affordance/edge treatment so hidden comparison columns are discoverable; do not shrink Hebrew table copy, stack away semantic relationships or change article text. Screens: `detail-table-390-light`, `detail-table-1280-dark`. |
| A1 — frame/section ownership | Live public frame is 350px/20px gutters at 390px, 1200px/40px gutters at 1280px. Section padding is 65px/100px. Tokens declare `--frame:1120px`, `--section-pad:clamp(56px,8vw,104px)`; journey frame is 1220px; shell uses MUI `lg`. | Multiple layout authorities are a confirmed source-maintenance issue, not proof every frame should match. Name contextual variants before consolidation; preserve current per-context geometry unless PM approves a measured alignment change. |
| A2 — legacy header size roles | Source `--header-h:64px` / shrunk 56px versus actual shared 76px header row (77px outer box including border). | Inventory sticky-offset consumers before retiring stale roles. Source risk; no live header overlap observed. |
| A3 — duplicate theme authority | Ten identical `[data-light]` variable assignments appear in `app/tokens.css` and `public/courses/masa-banishima/design.css`. | Recomputed source duplication. Consolidate only with computed-style/cascade parity in both schemes; retain independent artwork and `.site-stats` dark variant. |
| A4 — parallel action styles | Native public `.site-button`, journey `.button` and MUI buttons own separate padding/gap/density rules. Current public minimum heights 52px mobile / 54px desktop; journey 52px; shared minimum target 44px. | Unify semantic roles and explicit densities. Preserve approved silhouettes; the audit does not show undersized targets. |
| A5 — thumbnail variant ambiguity | Home is 4:3 at 96×72px, index preview is 8:5 (316×197.5px at 390px), article hero is 16:9 contain. Existing `docs/p2-editorial-layout.md` previously describes homepage previews alongside the 8:5 variant. | Clarify the authoritative compact/list/hero contracts and share compatible implementation, not one forced ratio. Source and live geometry agree. |
| A6 — reading rhythm ownership | Article frame uses 48/80px padding and body max 65rem, versus shared 68ch reading role; multiple explicit margins/gaps remain outside spacing tokens. `.site-content` uses overflow clipping. | Name editorial/marketing contexts; consolidate without silently changing measure. Inspect descendant clipping in addition to root scroll width; decorative orbits and local table overflow are intentional. |

The shared mobile drawer already works: physical-right box x=54.61px, width=335.39px,
height=844px at 390px; rows are 48px, focus enters the panel, body scrolling locks,
and Escape returns focus to the trigger in both themes. Preserve this behavior rather
than inventing a navigation redesign. All final page roots had zero horizontal overflow;
known offscreen nodes were decorative hero orbits and the contained article table.

## P0 — critical 390px finish and reliable image delivery

**PM / UX + Executing Engineer; Architect owns the shared solution.**

1. L1: diagnose the HTTP 500 public article-media response read-only first. Restore
   delivery of the already-approved 5008 image; do not replace its identity, bypass
   access control or modify unrelated/protected media. Keep home and article hero
   resolution consistent. Add a brand-consistent thumbnail fallback for unavailable
   image responses while retaining intended aspect ratio and original article art.
   Any content/data operation outside authorized implementation scope needs its own
   authorization; this plan is not permission to change staging data.
2. Add a regression for media-response/decoded-image readiness at both usages, plus
   missing-image fallback behavior. Verify 390/1280 light/dark screenshots with fonts
   and images fully decoded. A saved broken-image PNG proves the finding, not success.
3. Re-run the five-route read-only matrix after the fix; preserve zero page overflow,
   ≥44px targets, ≥12px minimum text, working drawer and local RTL table scrolling.
   Hosting failures must be recorded and retried within the bounded audit budget,
   not misclassified as usable theme cells.

Exit: approved asset returns successfully and decodes at both usages in all four
width/theme combinations; no blank hero/thumbnail or layout jump; CI, regression,
PM screenshot acceptance and mandatory independent security review pass.

## P1 — component rhythm and CSS/token ownership

**Architect + Executing Engineer; PM checks the same visual identity.**

| Work item | Findings | Implementation / acceptance |
| --- | --- | --- |
| Compact-card rhythm contract | L2, A5 | Own metadata/action spacing in the compact variant instead of inheriting the generic 26px bottom margin. Compare a scale-aligned inset/gap revision against real 390px long titles. Retain the 96×72 thumb, 20px title, readable full approved action text, ≥44px target and no clipping. Record intended pixel change; do not add another route-specific tail override. |
| Frame/section/header variants | A1, A2, A6 | Inventory consumers, distinguish public/editorial/journey/MUI frames and sticky offsets, then introduce semantic aliases. Preserve measured per-context widths/heights in a behavior-neutral cleanup; any visible adjustment is an explicit polish item. |
| Single theme mapping owner | A3 | Remove duplicated light-shell assignments from journey stylesheet, preserve intentional art/stats exceptions. Compare computed tokens/surfaces and first paint across landing and non-landing roots; existing persistence/parity tests pass. |
| Shared actions and card primitives | A4, A5 | Extend renderer, `ArticleCards`, shared image selection and MUI adapter. Name compact/list/course variants and share compatible state/spacing rules. Avoid one universal card; preserve 4:3 / 8:5 / 16:9 semantics. |
| Editorial/table ownership | L3, A6 | Retain sanitized source, rebased headings, punctuation protection, labelled focusable scroll wrapper and original diagrams. Reuse shared reading rules; include keyboard RTL, long labels and descendant-clipping checks. |
| Spacing migration | L2, A1, A4, A6 | Move repeated offsets to semantic roles backed by the existing scale, with documented optical/contextual exceptions. No blanket “round all values” change. Demonstrate visual equivalence for behavior-neutral refactors. |

Exit: one canonical color/theme source, documented layout/component variants, compact
card rhythm accepted at 390/1280, no patch layers or accidental visual changes, relevant
unit/E2E and CI green, real RTL light/dark captures and independent security CLEAN.

## P2 — fine polish after foundations are stable

**PM / UX owns the small-detail backlog; Architect prevents drift.**

- L3: test a subtle existing-palette overflow affordance/edge treatment and focus state
  for the table's 978px mobile scroll extent. Preserve current semantic region, native
  table and working ArrowLeft behavior. Reuse approved labels; no new Hebrew copy
  is authorized here. Do not treat the wide table as broken page overflow.
- L2/A5/A6: tune caption/meta baselines, title-to-body rhythm and card/action alignment
  only where a measured before/after shows improvement. Keep the 60px mobile marketing
  hero role distinct from the 32px editorial h1; preserve hero composition and reading
  measure rather than shrinking either to imitate another template.
- A4/A3: reconcile hover/focus/reduced-motion details across native/MUI surfaces;
  verify paper/photo contrast in both schemes and local empty/filtered fixtures.
  Preserve existing drawer geometry/focus and inventory footer contacts without clicks.

Exit: each small polish item has a measured before/after, spec reference, PM acceptance,
relevant regressions, real capture matrix and no identity/content/behavior regression.
This list is not approval for a wider redesign.

## Delivery and gates

Each phase is an independently reviewable feature PR into `develop`. PM / UX checks
390px hierarchy and screenshot finish; Architect enforces DESIGN-SPEC ownership;
Executing Engineer supplies implementation, unit/E2E and real visual evidence;
Security Manager supplies the mandatory independent pre-merge verdict on the exact
commit. CI green cannot replace the independent security or visual gate. The broader
pixel workflow remains deferred as documented in `docs/systemic-visual-gate.md`;
this plan does not claim branch protection or that workflow is active.

This documentation PR is to remain unmerged. Keep `main`, production, Render deploys,
`autoDeploy: no`, existing course/user/enrollment data and sending configuration
untouched. Never commit `NEW-STRINGS.md`. No external messages, purchases, publishing
or deletions without specific prior Aharon approval; pass that boundary to delegated
bots. The requested feature push and PR into `develop` are authorized, not publishing.
