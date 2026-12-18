# Visual alignment plan: polish the existing identity

Scope: small visible polish plus clean token/CSS/component foundations. **No redesign**,
new palette, new tone, new page structure, new photography or rewritten Hebrew copy.
The binding contract is [DESIGN-SPEC.md](DESIGN-SPEC.md). Implementation is phased on
feature branches into `develop`, with independent review; this PR changes docs only.

## Audit result and confidence

On 18 December 2026, the read-only staging matrix covered five requested URLs,
390×844 and 1280×900, requesting light and dark: **0/20 usable site cells**. Every
initial document response was HTTP 503 with a Render application-loading title.
All 20 full-page PNGs show hosting interstitials. They must not be used as approved
visual baselines, evidence of RTL/theme correctness or evidence of product defects.
No 502 occurred. The runner implements 60-second waits with three retries for 502;
requests were serial and page navigations spaced by at least 3.1 seconds, under an
exclusive PID/job/UUID lock with ownership-checked exit/signal release. No deploy,
login, form submission, data update or external contact action was performed.

Source inspection uses develop commit `486e85cd32c89032c07ff6527627dc0022d10c00`.
A separate local browser fixture measures the real production CSS and local fonts,
with representative markup, at both widths/themes. It does not render real CMS pages,
the shared MUI shell or article 5008. Source risks and fixture observations below are
not confirmed live visual defects. A successful staging re-audit must identify the
actual small 390px gaps before any pixel-changing implementation begins.

Evidence lives outside Git in `/srv/codex/projects/kod-design-spec-work/`:

| Artifact | Meaning |
| --- | --- |
| `audit.json`, `audit-status.json`, `audit-run.log` | Failed live cells, HTTP statuses and measured interstitial DOM; no deployed build attestation |
| `shots/home-390-light.png` and matching route/width/theme names | Staging failure evidence; five routes × two widths × two requested schemes |
| `source-dom-measurements.json`, `shots/fixture-css-*.png` | Four isolated CSS fixture cells; explicitly not staging screenshots |
| `css-source-findings.json` | Ten identical light-theme mappings across token and journey styles |
| `rules-change.diff` | Append-only four-role rule change, outside the application repository |

## Findings and traceability

| ID | Evidence / observation | Practical implication / confidence |
| --- | --- | --- |
| A0 | All five staging routes return 503 in every requested cell. | Critical evidence blocker. Actual mobile alignment, typography, touch targets, nav, cards and article tables remain unverified. Confirmed hosting response; no website defect inferred. |
| A1 | `site/site.css`: 20px mobile gutters; `site-section` padding 65px mobile / 100px desktop. Fixture confirms 350px frame at 390px and 1200px at 1280px. `app/tokens.css` declares `--frame:1120px`, `--section-pad:clamp(56px,8vw,104px)`; journey CSS declares frame 1220px; shell uses MUI `lg`. | Multiple layout owners can create cross-page alignment/spacing drift. Preserve current variants pending real screenshot comparison; do not globally substitute token dimensions. Source + fixture confirmed, live mismatch unverified. |
| A2 | Tokens declare `--header-h:64px` / shrunk 56px, while `SiteHeader` fixes its shared row to 76px. | Potential sticky offset/scroll alignment inconsistency for consumers. Inventory actual uses before retiring legacy roles. Source confirmed; no observed header collision. |
| A3 | Ten identical `[data-light]` variable assignments appear in `app/tokens.css` and `public/courses/masa-banishima/design.css`. | Duplicate theme authority can diverge; consolidate only with computed-style/cascade parity in both schemes. Source confirmed. |
| A4 | Native public `.site-button`, journey `.button` and MUI buttons own separate padding/gap/density rules. Current public heights 52px mobile / 54px desktop; journey 52px; shared minimum target 44px. | Shared action semantics need one contract and explicit densities. Preserve approved silhouettes; no current undersized-target defect demonstrated. Source confirmed. |
| A5 | Home `.site-article-card` has 96×72px 4:3 thumb, 16px inset/gap and a 204px content column in the 390px fixture. Index `.article-preview` is 8:5; fixture preview 316×197.5px. `docs/p2-editorial-layout.md` previously describes homepage previews together with the 8:5 variant. | Narrow title column needs real long-title/CTA/punctuation verification. Codify compact/list variants and correct the ambiguous design authority. Ratios are intentional contracts, not grounds to resize every thumbnail. Source + fixture confirmed; live wrap defect unverified. |
| A6 | Article table cells have 144px minimum width and local overflow wrapper. Fixture produces 581px table inside 350px region at 390px, without page overflow. `.site-content` uses `overflow:clip`. | Validate local RTL scrolling, keyboard focus and discoverability on article 5008; clipped descendants can evade root overflow tests. Wide table is expected, not a defect. Fixture confirmed; real article content/table interaction unverified. |
| A7 | Article frame uses 48/80px padding, reading body max 65rem, versus shared 68ch reading role; multiple explicit margins/gaps remain outside the spacing tokens. | Name editorial/marketing contexts and consolidate ownership without silently changing measure or rhythm. Source confirmed; no justification for narrowing the current reading column yet. |
| A8 | Existing theme doc deliberately keeps paper cards warm in dark mode; `.site-stats` has its own dark remapping. Article/hero/photo palettes differ intentionally. | Prevent false-positive “dark mode fixes” and broad palette replacements. Recheck composited contrast after any migration. Source confirmed; staging colors unverified. |

## P0 — restore evidence, then fix only confirmed critical 390px polish

**PM / UX + Executing Engineer; Security Manager validates the read-only boundary.**

1. A0: re-run the five-route matrix when staging responds normally, without initiating
   a deployment or changing Render settings. Capture build SHA, actual theme/RTL,
   loaded fonts/images and final route status. If the service remains unavailable,
   leave the audit blocked and report it; never substitute fixture PNGs for staging.
2. A1/A2/A5: examine real 390px header/brand/actions, left/right content edges,
   heading line breaks, metadata/CTA wrapping and section transitions; compare each
   with its 1280px counterpart in both schemes. Record selector, bounding boxes,
   computed font/line-height/insets and before screenshot per confirmed defect.
3. A4/A6: test all effective touch targets (≥44×44px, checkbox label included), visible
   focus, drawer scroll/focus return, clipping and table scrolling on `/articles/5008`.
   Separate decorative overflow and local table overflow from cropped content.
4. Fix confirmed critical defects in small spec-driven PRs: for example a measured
   cropped label, overlapping action or inaccessible scroll region. Choose the shared
   component owner, preserve typography/palette/content and add a reproducing
   unit/E2E regression plus new real before/after captures. These examples are an
   acceptance checklist, **not findings claimed by this blocked audit**.

Exit: 20/20 usable cells; route/status/build/theme assertions pass; no actionable text
clipped, no unintended page overflow, legible real Hebrew wraps, ≥12px minimum visible
text and ≥44px effective targets. PM records actual top mobile gaps or explicitly
records none. A still-blocked route prevents claiming the audit is complete.

## P1 — consolidate CSS, tokens and component ownership

**Architect + Executing Engineer; PM checks pixel preservation.**

| Work item | Findings | Implementation / acceptance |
| --- | --- | --- |
| Name frame/section/header variants | A1, A2, A7 | Inventory consumers, distinguish public/editorial/journey/MUI frames and sticky offsets, then introduce semantic aliases. Preserve measured per-context widths and heights; remove obsolete roles only after usage checks. |
| Single theme mapping owner | A3, A8 | Remove duplicated light-shell assignments from journey stylesheet, preserve intentional art/stats exceptions. Compare computed tokens/surfaces and first paint across landing and non-landing roots; existing theme persistence tests pass. |
| Shared actions and card primitives | A4, A5 | Reuse existing renderer, `ArticleCards`, shared image selection and MUI adapter. Name compact/list/course variants, share compatible state/spacing rules. Avoid one universal card that destroys the existing layouts. Preserve 4:3 / 8:5 / 16:9 semantics. |
| Editorial/table ownership | A6, A7 | Retain sanitized source, heading rebasing, punctuation protection, local scrolling and original diagrams. Reuse the table wrapper/reading-text rules. Include keyboard RTL, long labels and nested clipped-content checks. |
| Spacing/type migration | A1, A4, A7 | Move repeated offsets to named semantic roles backed by the existing scale; keep documented optical/contextual exceptions. No blanket “round all values” change. Demonstrate visual equivalence for behavior-neutral refactors. |

Exit: one canonical color/theme source, documented layout/component variants, no new
per-route patch layers, no accidental visual changes, relevant tests and PR CI green,
real 390/1280 light/dark RTL verification and independent security review CLEAN.

## P2 — fine polish after foundations are stable

**PM / UX owns the small-detail backlog; Architect prevents drift.**

- A1/A5/A7: use the recovered live audit to tune optical alignment, caption/meta
  baselines, title-to-body rhythm and card/action spacing only where a screenshot
  shows a concrete inconsistency. Preserve approved hero composition and readable
  article measure; do not shorten the hero merely because it exceeds one viewport.
- A5/A6: refine thumbnail crop consistency and table-scroll discoverability without
  changing scientific figures, source text or essential reading order. Reuse approved
  labels; any new Hebrew copy needs its separate authorization.
- A4/A8: reconcile hover/focus/reduced-motion details across native/MUI surfaces,
  verify paper and photo contrast in both schemes, and check empty/filtered states
  on local fixtures before safe staging reads. Inventory footer contacts without clicks.

Exit: every polish item has a measured before/after, spec reference, PM acceptance,
relevant regressions, real capture matrix and no identity/content/behavior regression.
Do not treat this list as approval for a wider redesign.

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
