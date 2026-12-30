# Binding website design specification

Status: binding implementation contract for preserving the existing website identity.
Owner: Architect, with PM / UX approval and independent Security Manager review.
Source baseline: `develop` at `486e85cd32c89032c07ff6527627dc0022d10c00`, 18 December 2026.

This is polish and infrastructure work, **not a redesign**. The approved palette
shift is from forest/night and warm paper to **Cosmic Amethyst** on
`develop`/`staging` only: indigo night surfaces, amethyst paper, gold actions and
warm semantic errors remain, alongside Hebrew serif headings, quiet sans-serif
copy, nature photography, tone, content, information architecture and existing
component silhouettes. Industrial-standard means precise alignment, legible
rhythm, reliable interaction and maintainable implementation. It does not mean
replacing the brand beyond the approved color shift.

## System component store availability

`SystemComponent` extends optional `ComponentSources`: `backup: {url, label?, note?}` or explicit `isUnique` / `uniqueNote`. The per-system registry keys metadata by the primary product URL, not list position or translated names. Future systems register data without product-specific JSX. Missing metadata stays silent; it never implies uniqueness. Credential-free HTTPS backup URLs are validated before rendering; a valid backup takes precedence over a contradictory unique flag.

The sourcing row lives after specifications inside the existing card. It uses shared spacing, surface, line, text and link tokens, logical RTL properties, wrapping and a 44px link target. Its default label is `גיבוי (חנות אחרת)`; explicit unique products show `גיבוי: ייחודי` with the supplied note. Latin specifications use the existing bidi isolation. All system article and product anchors open with `target="_blank" rel="noopener noreferrer"`. Payload Admin is outside this contract. Verify RTL at 390px and 1280px in light/dark, keyboard focus, exact destinations/notes and no horizontal overflow with `ops/qa/system-detail.cjs`.

## Evidence and limits

The signed-out staging audit covered `/`, `/articles`, `/articles/5008`, `/courses`
and `/systems`, at 390×844 and 1280×900, in explicit light and dark fresh contexts.
After an initial HTTP 503 hosting-loading pass, staging recovered without intervention.
The final matrix rendered **20/20 HTTP 200 website cells**, all `dir=rtl`, with resolved
scheme matching the requested scheme and `x-build-sha` matching the source baseline.
No page-level horizontal overflow or sub-44px visible actionable targets were measured.
This is an audit, not a clean product visual sign-off: article 5008's image request
returns HTTP 500, affecting its hero and the homepage thumbnail in both schemes/widths.
Image readiness failures are recorded rather than hidden or treated as successful decode.

Evidence is retained in `/srv/codex/projects/kod-design-spec-work/`: `audit.json`,
`audit-status.json`, `audit-run.log`, and `shots/<route>-<width>-<theme>.png` contain the
final live matrix. `detail-audit.json` adds actual media-response statuses, card rhythm,
RTL table keyboard scrolling, minimum text/target checks and drawer focus/geometry;
`shots/detail-*.png` shows the relevant live sections. `shots/nav-390-*.png` contains
mobile drawers. `initial-audit.json`, `initial-audit-status.json`, `initial-audit-run.log`
and `shots/initial-*.png` retain the first failed hosting pass and are not baselines.

`source-dom-measurements.json` and `shots/fixture-css-*.png` separately measure an
isolated production-CSS fixture with local fonts and representative markup. They are
not deployed pages. Live media/spacing findings and source-only architecture risks
are distinguished in [VISUAL-ALIGNMENT-PLAN.md](VISUAL-ALIGNMENT-PLAN.md). The audit
captures current behavior, including defects; it does not approve pixel changes or
replace independent PM visual acceptance of a future implementation.

Existing specialized documents explain behavior and history. This document is the
single design authority; retain their compatible behavior, tests and security rules.
Use `docs/theme.md`, `docs/site-shell.md`, `docs/p2-editorial-layout.md` and
`docs/systemic-visual-gate.md` as implementation references. Do not copy their values
into parallel token systems. No runtime, deployment or CI configuration changes are
introduced by this documentation PR.

## Color, surfaces, borders and elevation

`app/tokens.css` is the canonical token owner. Consume semantic custom properties,
including through MUI adapters; never duplicate a palette in component `sx` or route
CSS. Existing numeric MUI adapters may remain where required by the framework, with
parity tests. The following are the approved Cosmic Amethyst enrichment values (December 2026).

| Role / token | Explicit dark | Light |
| --- | --- | --- |
| Canvas `--night` | `#090c1c` | `--paper` = `#ede8f6` |
| Raised card `--night-2` | `#16153a` | `--paper-2` = `#ffffff` |
| Deep shell `--night-3` | `#060713` | `--paper` |
| Alternating `--section-band` | `#0f1129` | `#e2daf1` |
| Shell text / muted | `#f6f4fa` / `#b9b3d6` | `--ink` = `#141033` / `--ink-muted` = `#474069` |
| Card border | `rgba(196,163,255,.28)` | `--line-paper` = `#d3c8e8` |
| Paper control border `--line-paper-ui` | `#706794` on paper | Same |
| Gold fill `--gold` / text `--on-gold` | `#fbbf24` / `#181004` | `#f59e0b` / `#181004` |
| Amethyst `--amethyst` / bright decoration | `#c4a3ff` | `#6d28d9` / `#7c3aed` |
| Ocean Teal `--teal` / `--teal-text` | `#2dd4bf` | `#0d9488` decoration / `#0f766e` text |
| Sapphire `--sapphire` / bright decoration | `#60a5fa` | `#2563eb` / `#3b82f6`; text `#1d4ed8` also clears lavender canvas |
| Cool text on alternating band | Teal / Sapphire as above | `--teal-on-band:#0b625c` / `--sapphire-on-band:#1d4ed8` |
| Paper link / focus | `--link-accent-paper`, `--focus-on-paper`: `#6d28d9` | Same |
| Semantic error `--terra` | `#8c482b` | Same |

Primary CTA paint is exactly `linear-gradient(135deg,#f59e0b 0%,#d97706 100%)`
in light and `linear-gradient(135deg,#fbbf24 0%,#e08e36 100%)` in dark, with
`#181004` text meeting 4.5:1 at both endpoints. Gold remains a fill on light
surfaces; light links and focus use saturated amethyst.

Shared hero gradients, photographs, logo geometry, typography, spacing and grids
remain unchanged. Preserve cookie-authoritative prepaint and `system | light | dark`
persistence. Independent email and artwork roles retain their existing paints.
The generated standalone email token embed must be refreshed when canonical CSS
changes; the numeric email adapter remains unchanged.

Alternating section bands use zero additional selector specificity so a rich dark
about/closing variant wins in both odd and even positions. These feature bands use
`--feature-*` roles and **locally rebind** shell text, muted text, link, accent,
water, border, native-control and focus aliases. Inherited aliases from a light
ancestor have already resolved: changing the background alone is insufficient.
Raised cards consume a subtle radial `--card-highlight` in dark and a noticeable
soft `--sh-card` in light. Stats use raised cards on a deep band in dark.

The existing domain card heading is the pill; do not duplicate or invent copy.
`data-domain=breath|water|system` maps respectively to Amethyst, Ocean Teal and
Sapphire. Its icon badge, heading pill and subtle top edge consume the same
semantic signature, with decorative and text colors kept separate. Article topic
links alternate teal/sapphire; stats and survey-result charts consume cool series
roles without changing labels or values. Cool text on a lavender band uses the
darker band variants; `#0d9488` is reserved for decoration in light.

Use a 1px token border. Decorative dividers are not substitutes for readable control
boundaries. Verify all text and button-label contrast ≥4.5:1, and essential control
and focus contrast ≥3:1 against the actual composited background. Preserve artwork
opacity and gradients; assess copy over the worst visible portion of a photograph.

| Shape / elevation | Existing contract |
| --- | --- |
| Small / medium / large radius | `--r-sm:8px`, `--r-md:16px`, `--r-lg:24px` |
| Compatibility `--r-pill` | Alias to `--r-lg`, not a new unlimited-pill style |
| Header shadow | `--sh-header:0 10px 30px -18px rgba(0,0,0,.5)` |
| Card shadow | Dark `--sh-card:0 24px 60px -28px rgba(0,0,0,.55)`; light `0 16px 40px -16px rgba(62,35,110,.28)` |
| Gold shadow | `--sh-gold:0 18px 50px -24px rgba(244,195,125,.45)` |
| Action shadow | `--sh-action:0 8px 24px #0002` |

Keep circular icons/orbits and the existing portrait silhouette as art exceptions.
Use elevation for the existing interaction or surface hierarchy, not every card.

## Hebrew typography and RTL

Document roots are `lang="he" dir="rtl"`. Use `--font-heading`:
`JourneySerif, "Frank Ruhl Libre", Georgia, serif`; body uses `--font-body`:
`JourneySans, "Heebo", "Assistant", "Segoe UI", sans-serif`. Serve the existing
Hebrew and Latin WOFF2 subsets; wait for font readiness before measuring or capturing.

Values below assume the existing 16px root. Preserve user zoom; never force a smaller
root to make a mobile layout fit.

| Role | Token / size | Line-height contract |
| --- | --- | --- |
| Caption / metadata minimum | `--fs-caption:.75rem` (12px) | ≥1.5 for credits; never below 12px |
| Eyebrow / small | `--fs-eyebrow:.8rem`, `--fs-small:.875rem` | ≥1.5 for wrapping metadata |
| Control / body / lead | `--fs-control:1rem`, `--fs-body:1.0625rem`, `--fs-lead:1.125rem` | Body `--lh-body:1.75`; site prose 1.8; article prose 1.9 |
| Editorial h3 | `--fs-h3:1.25rem` | 1.5 in article/list contexts |
| Editorial h2 | `--fs-h2:clamp(1.6rem,3vw,2.2rem)` | 1.5 in article body |
| Editorial h1 | `--fs-h1:clamp(2rem,4vw,3rem)` | 1.2 in article frame |
| Card title / statistic | `--fs-title:1.875rem`, `--fs-stat:2.5rem` | 1.2, preserving existing card hierarchy |
| Marketing hero | `--fs-hero:clamp(3.75rem,7vw,6.25rem)` | 1.04 in `.site-hero` |
| Marketing section | `--fs-section:clamp(2.25rem,4.7vw,4rem)` | 1.13; current mobile section heading is 40px |
| Feature / course card | `--fs-feature:clamp(2.6rem,4.8vw,4.5rem)`, `--fs-card:clamp(1.875rem,3vw,2.625rem)` | Preserve respective component context |

These contextual roles are intentional, not permission for per-page font patches.
The existing general `--lh-heading:1.15` remains a fallback. Marketing title tracking
is currently −.035em; do not extend it to body copy or tighten Hebrew to fit a row.

One inline emphasis token, `.text-emphasis`, is shared by site copy, email HTML
(`font-weight:600` inline) and Lexical lesson bodies (bold text-format bit 1):
`font-family:var(--font-body)` (JourneySans, the served Heebo face),
`font-weight:600`, `color:inherit`. It never adds guillemets, shadows, borders or
new colors; the surrounding surface's inherited ink is preserved in light and dark.
Authored plain strings use paired `**...**` markers rendered by `EmphasisText` as
safe React text; legacy guillemet pairs are normalized on read and migrated in
Lexical data, never emitted to visitors.

Use one page h1; section h2; card h3 under a section, or h2 on standalone lists.
Rebase imported article headings without changing source text. Preserve approved
line breaks; protect closing punctuation with the shared `ArticleTitle` behavior.
Body/list text aligns to logical start, including imported centered formatting.
Use logical margin/padding/border/inset. Isolate dates, URLs and numerical runs with
`bdi` or `dir="ltr"` only where appropriate. Preserve DOM reading order; do not
reverse the document to imitate RTL. Keep full accessible labels when truncating
breadcrumb text; do not ellipsize article titles or essential action labels.

## Mobile-first spacing and layout

Design and verify at **390px first**, then **1280px**. Retain 320px stress and 768px
transition checks for shared components. Existing source rhythm is the starting
point, not a mandate to replace every offset in a single large change.

| Scale | Existing token values |
| --- | --- |
| `--s-1` through `--s-9` | 4, 8, 12, 16, 24, 32, 48, 64, 96px |
| General section role | `--section-pad:clamp(56px,8vw,104px)` |
| Shared frame / reading roles | `--frame:1120px`, `--reading:68ch` |
| Actual public `.site-wrap` | 390px: 350px wide, 20px gutters; 1280px: 1200px wide, 40px gutters |
| Current public sections | 65px block padding at ≤600px; 100px desktop |
| Article frame | 48px top / 80px bottom; current max-width 76rem |
| Article body | Current max-width 65rem; do not silently replace with 68ch |
| Cards / grids | Usual 24px gap; catalog desktop 32px, mobile 24px |
| Card insets | General mobile 24px; compact home article 16px; catalog mobile 24px |

The live matrix and isolated CSS fixture measured these public gutters and section/
frame paddings in both schemes. The fixture itself did not render the real shell or CMS page. The 1120px token, 1200px public
wrapper, 1220px legacy marketing frame and MUI `lg` container represent source drift
or intentional contexts requiring an ownership decision. Name explicit frame variants
before consolidation; preserve current per-context geometry until a measured polish
change is approved. Do not force them all to 1120px as an incidental refactor.

Use intrinsic height, `min-width:0`, wrapping actions and `minmax(0,1fr)` grids.
At 390px use one catalog/card column; existing two-column stats/steps are allowed
only when all labels and values remain readable. Preserve the catalog's 40px finish
before the footer. Do not reduce type, crop text or hide overflow to mask defects.
`overflow:clip` on `.site-content` requires descendant checks: a non-overflowing root
alone does not prove that content is visible. Distinguish decorative clipped orbits
and intentionally scrollable tables from cropped copy.

## Unified component contracts

A shared contract permits documented variants; it does not require identical page
composition. Extend the existing components before adding another implementation.

| Component / existing owner | Binding contract |
| --- | --- |
| Header / `SiteHeader`, `SiteShell` | One shared sticky header, 76px single row, MUI `lg` container; 44×44 icon actions. Desktop nav at the existing MUI `md` breakpoint. Brand stays legible at 390px; mobile row contains only brand and navigation trigger. Desktop account controls and theme popover stay unchanged. Preserve active longest-route semantics and skip link. Legacy 64/56px header tokens must not override this shell accidentally. |
| Mobile navigation / `SiteHeader` Drawer | Physical right-side RTL drawer, `min(86vw,360px)` width, `100dvh`; at 390px width is 335.4px. 48px wrapping rows, 44px close button, current-page state and grouped links. Show signed-in identity with shared display-name/initial helpers and isolated, wrapping email; render profile data as text only. Separate public navigation, learner links, account/signout and theme sections. Signed-out users receive the existing login destination and approved registration CTA to the course details page (never bypass registration gates). Use the existing inline theme radio group inside the modal, with persisted system/light/dark choice; all content beneath the fixed drawer heading shares a focus-padded scrollport. Consume semantic paper/ink/border/elevation tokens in both schemes. Trap focus; Escape/backdrop close; return focus; lock body scroll without shifting header. Dismiss on route/query or desktop transition. 250ms motion, zero for reduced motion. |
| Hero / `SectionView` in `site/renderer.tsx` | Preserve photograph, shade, copy hierarchy and actions. Current minimum heights: 710px mobile / 720px desktop; mobile copy padding 65/75px, desktop 85/90px. Treat these as audit candidates, not an instruction to shrink the hero. All text/CTAs must fit intrinsically without credit overlap; mobile actions stack in the existing style. |
| General cards / shared renderer | Token surface/border/radius, consistent inset and bottom action alignment. Whole cards are not new nested interactive targets. Keep single-card promotion as a named variant; do not enlarge compact article thumbs through generic selectors. |
| Home article cards / renderer compact variant | Existing 96×72px (4:3) thumb, 16px inset and gap, `--fs-h3` title. At 390px the fixture yields a 204px content column. Compact metadata uses `--s-2` (8px) block margins; the action shows `לקריאה` with the full headline in its accessible label and retains a ≥44px target. Preserve full headline wrapping and punctuation. At 601–1000px the current variant stacks; verify boundary behavior before refactoring. |
| Article listing / `ArticleCards` | Existing 8:5 preview, cover fit, muted photography, 16px inner radius and 24px outer card radius. 16px inset, 20px title with 1.5 line-height, wrapping metadata. Shared topic-image selection, stable link semantics. This is intentionally distinct from the compact home 4:3 thumbnail. |
| Article hero / `ArticleBody` | 16:9 paper frame, contain fit and 12–24px inset; preserve full scientific figures and original color. Do not apply cover crop or desaturation to body diagrams. Resolve live public assets through the existing renderer. Treat the observed HTTP 500 image response as a P0 delivery defect; restore the approved image, with a robust brand-consistent fallback for unavailable thumbnails, without changing protected-media access. A 404, zero-width or already-completed broken hero uses the same decorative paper/ink motif in the unchanged 16:9 frame, with no new copy. |
| Tables / article renderer + `.article-table-scroll` | Native table semantics, scoped scroll region, logical-start headers, top-aligned cells, consistent 13.6px/16px cell padding and token borders. Current cell minimum 144px; horizontal scrolling belongs to the wrapper. Label/focus the scroll region using existing approved copy, preserve RTL keyboard usability and an understandable scroll affordance. Fixture: 581px table inside 350px wrapper at 390px; no page overflow. Live article 5008 has a 1326px table in a 350px region, with 978px internal scroll extent (288px desktop). ArrowLeft moved scrollLeft from 0 to −40 with region focus retained. Preserve this working containment while making discoverability clearer; page overflow is not the defect. |
| Forms / existing signup and article search | Visible associated labels; inherit correct surface/ink; text inputs ≥16px font and ≥44px target; signup fields currently 52px high. Single mobile column, contextual help/errors associated to fields, stable status space. Checkbox label is the effective ≥44px hit area; native glyph size alone is not a failure. Never submit real forms during visual QA. |
| Buttons / native `.site-button`, journey `.button`, MUI adapter | Shared semantic intent and tokens, with existing contextual density (public 52px mobile / 54px desktop; journey 52px). Minimum effective target 44×44px; full labels wrap, icon spacing remains clear. Use link for navigation and button for action. Preserve loading, disabled, hover and keyboard-focus states. Consolidation must retain contrast on both shell and paper. |
| Empty/error states / `ArticleSearch`, not-found components | Preserve existing approved copy, search reset/recovery action and semantic status. Reuse typography, border, surface and spacing roles; no invented Hebrew or placeholder content. Test empty/filtered/long-query states on a local fixture. |
| Footer / `SiteFooter`, `BrandFooter` | Keep brand, help/contact and icon-only social navigation in one aligned RTL row at desktop widths (1280px), with a centered stack on mobile (390px); 44×44 targets and visible focus. Breathwork safety copy belongs on breathwork pages, never the global platform footer. Inventory external/mail/WhatsApp destinations without activating them. Legacy `.site-footer` styling does not authorize restoring an obsolete footer. |

## Architecture and implementation contracts

1. Tokens live once in `app/tokens.css`; component styles consume them. Remove the
   ten duplicate light-theme mappings in journey CSS only after cascade parity is
   demonstrated. Keep independent art roles and intentional contextual overrides.
2. Separate foundations, shared shell, component variants and editorial content.
   Avoid route-specific specificity escalation, global element patches and repeated
   `!important`. Document exceptions at the owning component.
3. Consolidate common card/image metadata and action rendering only where semantics
   match. The compact/list/hero aspect ratios are distinct named variants, not bugs
   to erase. Preserve source text, URL contracts and public/private projections.
4. Name frame, section, action and reading variants before migrating hardcoded
   offsets onto the 4px rhythm. Add an exception only with source and visual evidence;
   never round existing geometry during a behavior-neutral cleanup.
5. MUI remains an adapter to the same semantic roles, including portal paper and focus.
   Preserve theme prepaint, RTL stylis behavior, modality and accessible names.
6. Each polish PR maps to a finding, names affected contracts, records before/after
   evidence and adds meaningful regression coverage. No piecemeal CSS tail patches.

## Four-role gates and QA

| Role | Required evidence before the next gate |
| --- | --- |
| PM / UX | Mobile-first hierarchy and small-detail review; preserve identity; real screenshots of 390px and 1280px, light/dark, RTL; explicit acceptance for intended pixel changes. |
| Architect | Validate this single specification, token ownership, Hebrew type/spacing and component boundaries; confirm contextual exceptions and migration plan. |
| Executing Engineer | Spec-driven implementation, relevant unit and E2E regressions, local checks and real browser verification; record commit/build identity and limitations. Writer does not self-approve. |
| Security Manager | Mandatory independent pre-merge review of the exact candidate commit; record reviewer, scope and CLEAN/blocking verdict. Review safe rendering, access boundaries, links, input handling, secrets and unintended writes/deployment changes. No merge without this gate. |

For each affected route, capture 390×844 and 1280×900 in explicit light/dark with
`dir=rtl`, loaded fonts and decoded images after lazy-load scrolling. Record final
URL/status, resolved theme, build SHA and viewport. Test long Hebrew headings,
metadata, mixed-direction numbers, keyboard focus, touch targets, theme persistence,
mobile drawer, table scroll and empty states. Use 320/768 stress widths where needed.
Capture real screenshots and inspect both pixels and DOM geometry; a passing fixture
or a saved screenshot alone is not a visual sign-off. Mask names, emails, inputs and
sensitive data before saving. Keep screenshots outside the source PR.

Acquire `/srv/codex/staging.lock` exclusively with PID/job/UUID; refuse an existing
lock and release only the matching inode/token in an exit/signal trap. Space page
navigations by ≥3 seconds; on 502 wait 60 seconds and retry at most three times.
Bound the audit to about 10 minutes. Record 503/loading/error documents as failures,
not usable theme cells. Use signed-out reads for these five routes; block mutations,
never trigger playback, submit forms, change data or activate contact links.

Run relevant existing unit/E2E suites, lint/typecheck and required PR CI. The current
`article-table-layout` job is active. The broader pixel-comparison workflow described
in `docs/systemic-visual-gate.md` is held/deferred; this specification does not claim
it is active or configure it. A future valid comparison needs an independently
approved reference and a distinct candidate with attested SHAs; never overwrite a
reference to accept a difference. Mandatory independent review and security approval
still apply even if CI is green.

Feature branches and PRs target `develop`. This task leaves the PR unmerged. Never
touch `main`, production (`gameofcreation.tech`), trigger Render deployment or change
`autoDeploy: no`. Never commit `NEW-STRINGS.md`. No new UI copy is authorized here.
Before any bot sends an email/message outside the team, buys, publishes or deletes,
stop for approval unless the brief explicitly states Aharon approved that specific
action; pass the same rule to every delegated bot. Opening this requested docs PR
into `develop` is authorized and is not publishing.

### Cosmic enrichment acceptance

`tests/cosmic-enrichment.test.mjs` verifies independent approved cool-role values
and AA contrast across canvas, cards, alternating bands, feature bands and both
CTA endpoints. The frozen effective-light fixture is deliberately migrated for
this approved enrichment; independent email/art values remain intact.

Run `PALETTE_REPO=/path/to/checkout bash ops/qa/cosmic-enrichment.sh` with the
shared Playwright installation/cache. `cosmic-enrichment.browser.test.cjs` renders
the actual `SectionRenderer` with inert data/navigation adapters and local fonts.
It checks 390px/1280px in both themes, feature bands in both odd/even positions,
local focus aliases, domain headings/badges, cool chart and article-topic colors,
text contrast and horizontal overflow. Editorial and unknown-icon cards must not
acquire domain styling. Set `COSMIC_SHOTS` outside the checkout for masked captures.
The existing Cosmic acceptance suite also checks the unchanged logo geometry,
hero layers and exact per-theme gold gradients. These offline checks supplement
the local route matrix and independent visual/security review; they do not replace
those gates or authorize deployment.

### Public navigation context

Top-level pages (including Home, courses, articles and login) have no breadcrumbs.
Nested pages use one subtle nearest-parent back-link with an existing navigation
label; do not repeat the current heading or introduce a horizontally scrolling trail.

Individual `/articles/[id]` pages always return to `/articles` (`מאמרים`), including when the configurable primary menu omits Articles.

P1 article regressions: `node --test tests/home-article-action.test.mjs tests/footer-breadcrumbs.test.mjs`.
The installed `/srv/ops/qa/kod-p1-articles.cjs` entry (versioned in `ops/qa`) runs
real home renderer and breadcrumb components against inert local data. Set
`P1_ARTICLES_REPO` to the checkout, `NODE_PATH=/srv/ops/qa/node_modules` and
`PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers`; optional `HOME_THUMB_SHOTS` and
`P1_ARTICLES_SHOTS` retain synthetic screenshots outside the checkout. It checks
390/1280 light/dark RTL, plus 768px card layout, headline/context preservation,
compact metadata, 44px targets, keyboard focus and the Articles back-link click.
These fixtures supplement independent visual review; they do not prove live CMS availability.

### Structured system detail

`/systems/[slug]` uses the named `PortalFrame variant="system-detail"` wide frame,
without changing global containers. The existing shell owns the single nearest
`/systems` parent link, including when Systems is absent from the primary menu.
The editorial hero uses `--fs-h1`, the verbatim source intro and the approved
`מערכת ידנית` badge when that exact phrase prefixes the source title. No image or
marketing-height hero is implied for ordinary guides. The approved demo photo contract below applies only to `manual-ro-vortex`. Derived summary cells reuse source headings and
list-entry counts (not physical quantities).

`content/manual-system.ts` owns pure, conservative structure recognition. Only the exact legacy
title/intro/prerequisite/components/assembly/note sequence or the complete canonical
hydrogen sequence specializes. The latter adds principle, vortex, recorded setup,
videos, hydrogen connection, measurements, safety and, for legacy articles, documentation gaps in source
order. Unknown, extra, missing, duplicate or reordered sections retain the generic variant. Original inline text, punctuation and hrefs remain represented
exactly once in the body. Derived summary/badge repetitions are excluded from that
body-fidelity invariant. The source JSON contains approved visitor copy; internal Telegram, archive, local-file and author documentation TODO notes are excluded. Safety, ORP interpretation and direct-measurement caveats remain intact. The CMS schema remains unchanged. After the route validates record visibility and nonempty article presence, `content/public-system-article.ts` projects this canonical copy for `manual-ro-vortex`, including previously stored CMS articles. Other slugs retain their CMS article. This projection never creates a missing or unpublished guide.
The video heading alone is presented as `סרטוני הדגמה`; all source prose and links remain intact.

Use token surfaces, 24px insets/gaps, 32px mobile and 48px desktop section separation.
Components are a native ordered list, one column below 900px and two at desktop;
the unmatched last entry remains one column. Card headings contain the original
product link, with a separate native checklist control labelled by that link's
unchanged name. Model/order spans retain punctuation and residual text in static,
wrapping highlighted surfaces; mixed numeric/Latin spans use explicit `bdi dir="ltr"`. Prerequisite
recommendations keep their complete qualifications next to their original links.
The assembly remains a native ordered list with a vertical decorative connector
and redundant hidden numerals. The final note is a small muted label/callout, not h2.

No current guide has verified component images. The optional presentation-only
`images` map is keyed by stable component identity, accepts explicit local paths or
credential-free HTTPS, and requires independently verified provenance. Adjacent
names supply identity, so images have empty alt. Missing, invalid and failed images,
including failures completed before hydration, use compact decorative technical SVGs selected by component name, never position.
The seven current silhouettes depict the vessel, magnetic stirrer, tubing, hydrogen
generator, hydrogen diffuser, silicone gasket and charging station. Unknown names
use a neutral technical fallback; real images take precedence. Do not infer or scrape product images or reuse contextual photos.

Optional checklist state is a small client island: deterministic unchecked SSR,
read after mount, no default write, native semantics, no new state wording, no
backend/network write and no content strike-through. Keys include a version, slug,
content revision, entry index and stable component identity; only the exact stored
value `1` enables a check. Malformed/unavailable/quota-failing storage leaves usable
in-memory controls. Storage is personal convenience state, never an order record.

`ops/qa/system-detail.cjs` renders and hydrates the actual production presentation
with the canonical content and local fonts, checks 390/1280 light/dark RTL plus
320/768 stress widths, exact prose/links, grid/stepper geometry, keyboard checklist
reload, storage failures, generic/no-JS rendering and cached image failure. Set
`SYSTEM_DETAIL_SHOTS` outside the checkout for the four primary screenshots.
`SYSTEM_DETAIL_BASE_URL` switches to read-only staging route acceptance; a local
fixture pass does not establish staging availability or independent visual approval.

The `manual-ro-vortex` demo adds the approved `מערכת הדגמה` hero badge alongside
`מערכת ידנית` and the exact approved line `כהדגמה של רעיון ולא כמוצר מאושר` in
both hero intro and bottom note. These additions carry `data-demo-disclaimer`
and are excluded from source-prose fidelity checks. Other slugs are not inferred
to be demos. The canonical visitor content preserves the approved technical specifications and measurement caveats.

The demo alone adds the approved 1024x1024 real photograph at
`/images/systems/manual-ro-vortex-hero-v3.jpg`, with Hebrew alt and caption. It is
contextual full-system photography, not a component thumbnail. Reserve its native square frame at all widths; `object-fit:contain` preserves every edge with no empty sidebars. The demo hero uses a two-column RTL grid at >=900px: equal-width text on the right, photograph on the left, centered vertically with the shared spacing tokens. Below 900px, stack copy then the compact photograph. The photo fills its card edge to edge; the caption alone has an inset. Keep the existing palette and typography. Both the title and opening paragraph name reverse osmosis, glass pitcher, magnetic vortex and hydrogen enrichment.
The three source video links become cards with allowlisted `youtube-nocookie.com`
iframes, Hebrew titles, lazy loading, explicit dimensions and reserved 9:16 frames.
The grid is one column below 900px and three at desktop. Both media types reuse
existing theme tokens and carry `data-derived-media` for source-fidelity checks.
No generated image, arbitrary iframe destination or new global theme rule is used.
Browser QA stubs provider responses, verifies iframe URLs/geometry and captures
390/1280 light/dark RTL screenshots; it does not claim real YouTube playback.

### Lesson pages: compact media, reading and mixed navigation

Learner video and written routes share `LessonBody`, the scoped lesson link policy,
and `LessonNavigation`. Keep heading → optional media → meaningful written body →
existing surveys/progress → navigation in intrinsic normal flow. Only media reserves
16:9 (`width:100%; min-height:0`), including inactive, active and fallback states.
The first meaningful rich-text block starts exactly `--s-4` (16px) below media;
there is no stacked top padding/margin. Empty bodies render no article. Trim only
semantically empty edge paragraphs in presentation. Omit a leading rich-text heading
only when its normalized rendered text matches the displayed lesson title; preserve
internal paragraph breaks, subsequent headings, lists, rules, uploads, downloads
and stored content. Reset first/last block
margins. Use existing theme roles and reading width; no viewport spacer or clipping.

The full authorized ordered lesson sequence supplies the outline and manual
adjacency, including written-only lessons. If no video is released, retain the shared
written outline rather than replacing it with a no-videos alert. Written access
must not wait below the
entire desktop sidebar/grid row. The main player column owns body and navigation;
a longer outline may extend beside it without delaying either. Access/publication,
survey gates and embedded playback/progress/resume semantics stay with their
existing owners. Auto-next remains video-specific; manual next/previous crosses
video/written boundaries without ID arithmetic, looping or hidden neighbors.

Navigation DOM/tab order is `השיעור הבא`, `השיעור הקודם`,
`חזרה לעמוד הקורס`. At 390px use full-width controls, 12px gaps and 44px minimum
targets, starting 24px after preceding content. At 1280px use that same order in
RTL wrapping flex: next physically right, previous left, course-return at inline
end. Titles describe available neighbors; omit unavailable directions at course
boundaries, including single-lesson courses. Available controls are real same-origin links with normal modified-click
behavior. Video links use `/learn/C?lesson=L`; written links `/learn/C/L`;
return always uses canonical `/learn/C`. A same-path return cancels auto-next,
closes the mobile drawer and focuses/scrolls the course heading. Committed lesson
selection, including browser history, focuses the new lesson heading.

Remove portal-owned outbound YouTube watch CTAs and secondary activation captions.
Authored lesson RichText resources remain clickable, including YouTube and Facebook.
The lesson URL resolver accepts credential-free HTTPS on any host and internal
HTTP(S), relative paths, queries and fragments. External HTTP, scheme-relative,
unsafe protocols, controls, backslashes and unresolved document references remain
escaped noninteractive text. Apply publicLinkProps at the final anchor boundary:
external destinations open with noopener noreferrer; internal destinations stay
in the same tab regardless of the editor newTab flag. Provider
iframe/API/thumbnail resources remain allowed. Third-party iframe chrome is outside
the portal-owned anchor guarantee; never cover or intercept its controls.

Standalone external lesson links and autolinks become stacked semantic resource
lists, including linebreak-separated links following prose in a single paragraph.
Partition only root paragraphs into valid block siblings; preserve inline links,
lists, unknown blocks, authored order and stored source. One native anchor fills
each card. Prefer authored titles; raw-URL-only labels use YouTube/Facebook or the
parsed hostname. Show the hostname in a separate LTR bdi, never the URL path/query.
No remote previews, nested controls or invented course copy. No CMS migration is
needed: the source/seed remains authoritative and unchanged. No existing approved
localized new-tab announcement was found; adding new Hebrew copy needs approval.

Cards use learner theme roles --night-2, --on-night, --on-night-muted, --line and
--link-accent. Use --s-3 gaps, --s-4 inset, --s-5 prose separation and --r-md corners;
keep a quiet single column at 390 and 1280, RTL logical alignment, intrinsic height,
44px minimum targets, full wrapping and a 3px unclipped --focus-on-shell ring.
Title/domain contrast is at least 4.5:1. Scoped lesson styles never reach /admin.

`ops/qa/lesson-resources.pw.cjs` and its dedicated Playwright config exercise the
actual source-generated closing unit and production LessonBody/LearnerTheme in a
clearly synthetic shell. See `docs/lesson-resources.md` for the one-worker runner,
screenshots and verification limits.

`ops/qa/lesson-ux.browser.test.cjs` renders the real components with inert local
provider/routing fixtures at 390/1280 light/dark and 320/768 stress widths. Run via
`LESSON_UX_REPO=/absolute/reviewed/checkout node /srv/ops/qa/kod-l4-lesson-ux.cjs`.
Set `LESSON_UX_SHOTS` to a job-owned directory for synthetic screenshots/geometry.
This proof never authenticates live users or writes staging data. Live staging
acceptance separately requires its normal preview gate and verified approved test
learner identity; record actual deployed SHA, lesson mapping, masked screenshots
and computed geometry. Synthetic evidence is not a diagnosis of a live huge void.

### Desktop lesson workspace

At >=1024px, the opt-in `PortalFrame variant="lesson-workspace"` constrains
only a mounted playable `VideoCourse`. Shared SiteChrome uses viewport grid rows
for actual header, breadcrumbs, frame and footer heights, without viewport offsets.
The course title stays anchored; optional surveys/tools occupy a bounded native
scroll area and remain reachable. The remaining height belongs to the course grid;
a continue card consumes its own auto row. Lesson media, body, progress and bottom
navigation scroll in one native pane, independently of the RTL sidebar's native
scrollport. Both panes retain focus padding and contained overscroll. Empty and
written-only courses stay in natural flow. No Admin or global body overflow rules.
Below1024px preserve the existing grid (MUI md=900), drawer, controls and copy
exactly. PR #377's top mobile lessons discovery bar and RTL drawer contract are preserved on <1024px.
Production-component fixture tests supplement, but do not replace, staging acceptance.

## Course waitlist extension

The opt-in course waitlist consumes the existing shell, Hebrew typography and
semantic tokens directly. Learner forms use 20px mobile gutters, at most 560px
content width, 52px controls, visible either-contact guidance, logical RTL layout,
LTR contact inputs, estimated-price context and generic course-specific request
confirmation. Errors preserve local values and success focuses its heading.
The Payload course workflow and native lists retain Payload's own theme; website
CSS/tokens are never imported into Admin. Domain and activation contracts are in
`docs/waitlist.md`; this section creates no independent palette or visual owner.

### Public navigation links

Public anchors use `site/link-policy.ts`: external HTTP(S) URLs open with
`target="_blank"` and `rel="noopener noreferrer"`. Preserve other rel tokens,
remove `opener`, and override caller/editor targets at the final render boundary.
Relative paths, hashes, mailto/tel, canonical `gameofcreation.tech` (HTTP/S,
default ports), and the exact configured public origin stay in the current tab.
Other subdomains, trailing-dot aliases and nondefault canonical ports are external.
Next injects the validated `siteOrigin()` as `NEXT_PUBLIC_LINK_ORIGIN` at its build
boundary for identical server/client classification; rebuild when that origin changes.
This policy does not replace URL validation or HTML sanitation. Lesson links pass
through their dedicated URL validator; article attachment URLs are classified after rewrite.
Payload Admin and outbound email renderers are excluded.

New dynamic anchors/Next/MUI renderers must apply `publicLinkProps` after caller
props, or delegate to the existing learner link/button boundary. Run
`node scripts/external-link-guard.mjs` (also part of unit tests). Its AST inventory
scans tracked and untracked source across the repository, excluding tests, QA,
outbound emails, frozen content and Admin. It checks aliases, dynamic/spread hrefs,
HTML injection boundaries, string anchors and navigational public assets. Narrow
internal-only expression exceptions with source evidence live in
`scripts/internal-link-exceptions.json`; they never exempt an entire file. This
syntactic guard supplements behavioral tests rather than proving arbitrary code safe.
Read-only browser fixtures: `NODE_PATH=/srv/ops/qa/node_modules node
ops/qa/external-links.browser.mjs`; uses actual production renderers, intercepts
third-party requests, checks popup opener/referrer and same-tab navigation, and
captures 390/1280 light/dark RTL evidence. This verifies fixture SSR and adapter
hydration, not a deployed site or CMS data.

System component primary, inline and backup anchors share this policy. The vortex
backup destinations and uniqueness metadata from PR #366 remain unchanged. Set
`QA_SHOTS_DIR` when running browser QA to retain screenshots in the job directory.


### Masa interest offering

The dedicated Masa journey uses resolved offering state for hero, details and registration FAQ. Interest is independent of checkout activation. Reuse waitlistCopy CTA/headline/purpose and the resolver's local course destination (including legacy /interest); missing or malformed destinations render no action. Hero reading order is primary, described purpose, secondary details link. Details retains badge, described purpose, primary and subordinate sharing. No price wrapper accompanies interest actions. Preserve open and legacy branches and preview-only Dmama Haya learner access.

Reuse Journey tokens, primary/secondary buttons, badge and registration-note typography in both RTL themes. Interest actions stack with --s-3 gaps, intrinsic desktop widths and full mobile widths; minimum 52px button height and wrapping labels. Notes have unique hero-waitlist-note/details-waitlist-note IDs. No CMS keys, new copy, admin or operational reconciliation changes.

### Optional PWA installation (tasks#36)

Public and learner roots share `pwa/metadata.ts` and one `InstallProvider`;
Payload Admin has neither metadata nor installation UI. The primary footer uses
one quiet text action, `התקנת האפליקציה`, after browser capability resolves.
iOS Safari shows only the approved inline hint on click:
`ב-Safari: שיתוף ← הוספה למסך הבית`. No automatic prompt or modal is used.
The action wraps with the existing footer and retains a 44px target and canonical
font, text and focus tokens in light/dark RTL layouts. Standalone hides it.

Launch paint intentionally uses canonical dark `--night` (`#090c1c`) in both
themes. `node scripts/generate-pwa-icons.mjs` regenerates PNGs from existing wave
geometry; opaque maskable artwork fits the central safe circle. Public root
metadata only owns manifest/apple tags and theme color.

`public/sw.js` is a lifecycle-only, network-only root worker: **no fetch handler,
no content storage, no offline course availability**. Activation removes obsolete
`tds-pwa-` caches only, preserves `tds-pwa-v1` and unrelated storage, then claims
clients. Bump its version marker for each worker change. Registration bypasses
the HTTP cache; update checks run on registration and foreground at most once a
minute without page reloads. Exact no-store worker headers survive authenticated
staging finalization; PWA assets remain gated. Root scope can control an Admin tab
opened after a public tab, but never intercepts any request. Root scope cannot
express a negative `/admin` exclusion.

Rollback requires a reviewed lifecycle-only worker at the same URL with changed
bytes/version, rather than removing the URL or broadly clearing origin storage.
Native Android/iOS installation needs device verification; synthetic event/UA
screenshots prove UI contracts only. See `ops/qa/pwa.spec.cjs` for loopback browser
coverage and `tests/pwa.test.mjs` for policy/lifecycle/security contracts.

The production proof reuses the owned disposable PostgreSQL/public-social runner:
`PWA_PLAYWRIGHT_CLI=/srv/ops/qa/node_modules/playwright/cli.js bash tests/run-public-social.sh`
(with the existing PG/browser environment prerequisites). It runs Playwright with
`--workers=1`, uses a fresh regular Chromium profile for genuine installation
events (incognito suppresses installation), and requires no engagement bypass.
The VPS entry `/srv/ops/qa/tds-pwa.cjs` requires both a loopback `PWA_BASE_URL`
and `PUBLIC_SOCIAL_FIXTURES` from that runner, so authenticated coverage cannot
silently skip. The staging browser matrix permits the worker and checks empty
content caches plus offline denial after gate-session expiry.

## Systems domain card photo

The homepage Systems card reuses `manualDemoPhoto` from the demo detail page: the
real supplied v3 JPEG and its existing alt text. The public homepage projection
applies it to saved CMS entries and removes the previous stock-image credit.
Use the shared card frame (8:5 mobile, 5:4 desktop), radius, lazy loading, spacing and theme surfaces;
render this equipment photo full-bleed with `object-fit:cover` and `object-position:center`,
with zero sidebars, natural colors (`filter:none`) and no hover zoom (`transform:none`).
Intrinsic 1024×1024 dimensions and the reserved frame keep image and frame bounds
identical for stable frames with no layout shift.
Sibling imagery and all approved public copy remain owned by their existing sources.
Verify `ops/qa/systems-card-photo.browser.test.cjs` at 390×844 and 1280×900 in light/dark.

### Mobile lesson discovery (Issue18)

VideoCourse owns the mobile lessons state and focus lifecycle; the presentation-only
MobileLessonNavigation owns its navigation surface. Below md, this row precedes
continue content, the selected lesson heading and video in DOM and visual order.
Use the existing שיעורים label with a decorative list icon, 44px minimum target,
night-2/night-3 surfaces, line border, r-md corners and shell focus role. The row
pairs discovery with the existing lesson position; desktop keeps its original
position metadata and outline. The shared SiteBreadcrumbs remains the single
nearest-parent back-link owner above the course heading: do not duplicate it inside
a video component or couple global navigation to playback state. Preview routes
retain their existing navigation too. No new Hebrew copy is introduced.

The modal retains the selected-step highlight, autofocus close control, Escape,
focus containment and return to trigger (or new heading after selection). Inherit
document direction rather than forcing RTL inside the portal. Both directions must
wrap without horizontal overflow. Test real components with synthetic Lesson2 of10
at 390x844 and 1280x900, both themes, plus LTR and viewport-change focus behavior.
Run `NODE_PATH=/srv/ops/qa/node_modules PLAYWRIGHT_BROWSERS_PATH=/srv/ops/qa/browsers
node --test ops/qa/mobile-lessons.browser.test.cjs`; set MOBILE_LESSONS_SHOTS for
fixture screenshots. This does not prove authenticated route/CMS availability.

### Mobile video lesson drawer containment (KOD-232 / tasks#18)

The video lesson drawer keeps its existing RTL anchor and 330px / 92vw width,
with an explicit viewport maximum and border-box padding. Match the shared
site drawer's 250ms transition and zero duration under reduced motion. Focus
arrives before a slide completes, so screenshot QA must await panel animations;
reduced-motion QA additionally checks containment immediately after focus. At
390px, panel, heading, close control, visible lesson cards and badges must stay
within [0,390], with scrollWidth no greater than clientWidth. The top mobile
lesson navigation and desktop outline remain governed by their existing layout.


## Homepage Prod restoration (tasks#58)

The homepage uses the full shared layout from `ca4d85f9`: hero, photo domain
cards, full course cards and full article cards with topic badges. Preserve the
Prod spacing, photography, orbit, gradients, actions, course schedule/description
and all existing approved domain/catalog/article copy. The only copy overrides
are canonical T (hero title), L (hero subtitle), and H2 (catalog heading).
The hero retains its approved eyebrow and primary/secondary actions. Enabled
learners retain the existing learning destination. No sentence-box strip or
compact homepage variants. Other stored editorial sections retain Prod behavior.

Shared CSS owns 720px desktop hero minimum height, 747px at 390px mobile,
89.6px desktop / 60px mobile H1, and 100px desktop / 65px mobile section padding.
Homepage section headings use balanced wrapping without altering their text.
No fixed content maximum height: long copy and zoom can expand naturally.
Payload Admin and About are outside this change.

Tests compare every preserved public slot with archived, SHA256-verified Prod
sources. Canonical Markdown remains byte-for-byte unchanged. Browser QA covers
390/1280 light/dark RTL guest/learner and breakpoint stress; synthetic CMS/auth
fixtures do not establish deployment or live CMS state. Writer: Codex; independent
reviewer: none. Independent PM/UX and Security review remain pre-merge gates.

## Optional silence levels (tasks#85)

`SilenceLevels` follows the landing heading, night/pale/gold, spacing and RTL
contracts. Its four ordered items use the approved copy module verbatim, and its
same-tab article link has a 44px minimum target. All new CSS is scoped to
`.silence-levels`. JourneyBody only exposes an optional slot after journey; the
page supplies it at render time exclusively for the identified private-preview
Render Staging service. Unknown configuration fails closed. Verify with
`tests/silence-levels.test.mjs` and `ops/qa/masa-silence-levels.cjs`.

### Task110 — content-aware story layout and photo heroes

Rich text uses one full-width column when portrait, note and complete action pairs are absent. Empty actions produce no DOM node. Meaningful companion content preserves the existing responsive two-column pattern. Keep existing typography, colors and RTL spacing at 390/1280 in light/dark.

Image-backed heroes use the shared translucent photo shade token after a successful load; unloaded, failed or absent images retain the existing opaque gradient. Photo credit is present only with a successfully loaded image. Loading state belongs to the small shared client image component; server content/copy stays in the renderer. The /water story note is cleared without replacement in seed, projection and the explicitly operated scoped migration. No other approved Hebrew copy changes.

## Task114: free course registration and display price stages

The existing RTL waitlist card remains the registration surface. Preserve its shell,
heading typography, theme tokens, 52px inputs/button and focus ring. At 390px,
labels precede full-width inputs; prices wrap as prose with each amount and ₪ kept
together in a `bdi`. At 1280px the form retains the existing 560px reading width.
The confirmation retains semantic live status, heading focus and reduced-motion
scroll behavior. Empty stages render no container. One/two stages use identical
spacing and one divider per stage, on both course and registration pages. Notes
are optional subordinate text, never payment instructions or checkout controls.

Use the existing Course waitlist Admin settings and revision/access boundary.
`priceStages` is an optional bounded JSON array of at most two `{label, amount,
note?}` values. A structured English-only editor avoids raw JSON entry. Stages
remain configuration-owned display metadata; commerce prices and payment intent
validation remain independent. This pragmatic extension avoids another collection,
join or parallel price manager for two display rows. `formHint` and `submitNote`
are optional plain text; existing headline/description/confirmation stay editable.

Masa's exact approved strings are recorded in `waitlist/masa-copy.ts` and seeded
by a versioned additive migration for the exact slug. Its form shows required name
and email only, with native client validation and independent server validation.
Reuse the previously approved name/email validation message from the water profile.
Do not accept query-only confirmation for this profile. Keep the existing honeypot,
rate admission, same-origin policy and generic duplicate confirmation.

The shared offering resolver refuses undated Masa commerce, including stale open
or conversion settings. Coupon/conversion entry points apply the same guard.
Setting a date alone does not open payments: existing explicit mode/readiness and
provider correlation gates still apply. The card and course CTAs use the existing
waitlist destination and approved free-registration label. No new Hebrew copy is
introduced outside the task's approved text.

Local proof: `ops/qa/task114-local.cjs` uses the real local app and an owned database
on 55494, refuses other origins, blocks external browser requests, and captures
390x844/1280x900 × light/dark × empty/error/success, price 0/1/2, catalog/course.
The engineer's verification is implementation evidence; independent Architect,
PM/UX and Security sign-off remain the coordinator's gates.

### Task114 F1–F3 follow-up

A course with the waitlist policy and `schedule.paymentRequiresDates=true` is a
scheduled free-registration offering: preserve its authored catalog description
and CTA; omit the pending-date action note and its aria-describedby association.
Other upcoming cards retain their note. Catalog/domain logic must not inspect a
Masa slug. The exact-slug migration configures data only.

`paymentRequiresDates` is an English Admin checkbox, default false for existing
and self-paced commerce. Existing datesAnnounced/startsAt fields describe schedule
facts, not whether an undated course may sell; registrationMode changes when
payments open, so none can persist this requirement adequately. One opt-in boolean
in the existing schedule group is the smallest durable policy, not a new profile
collection. When true, payment requires announced dates and a valid timezone-bearing
start, in addition to all existing schedule, activation, policy and provider checks.
Dates alone never activate checkout; conversion/coupon/legacy entry points use the
same offering resolver. Missing/false leaves legacy undated commerce unchanged.

Confirmation keeps role=status, polite live announcement and focused h2, rendered
as normal inherited body typography matching the intro (font size and weight),
inside a quiet --night surface with --line border, --r-md and --s-4 padding.
Preserve exact approved copy. Verify both catalog courses, both CTA destinations,
no pending-date text on Masa card/course/form and unchanged water notice at
390x844/1280x900 light/dark, including empty/error/success.

### Task114 optional waitlist headline

An explicit trimmed empty headline hides the large heading. The existing course
context becomes the single native h1, retaining paragraph typography and spacing;
no replacement copy is introduced. Nonempty headlines (including Water's approved
profile headline) retain their existing markup. Configured cohort labels may be
null; selected validated cohort labels retain precedence. Masa's exact default
route clears both headline and configured cohort label via a backed-up forward
migration. Admin saves an explicit empty string and must not restore default copy.


## Payment simulation (tasks#119)

A guarded technical English/LTR panel uses the existing night/paper, on-night,
line and focus tokens, 520px maximum width, 16px mobile gutters and 48px controls.
The surrounding public shell remains RTL. No public waitlist copy/CTA or Admin
language changes. The simulator projects a separate, authenticated synthetic-only Masa commercial
snapshot (360 ILS / stage A) and reuses the existing approved consent wording.
Its normal/conversion selector is technical English. It does not change public
commerce, screening, dates, registration policy, waitlist copy/CTA or the disabled
global conversion flag. Namespaced simulation checkouts own invitations and
synthetic entries; successful settlement reuses the existing payment/enrollment
intake and waitlist settlement operation. No fictional navigation course is needed
for a fresh learner with no enrollments. See payment-simulation.md for exact
identity, HTTP prerequisites, provenance and local/hosted proof boundaries.
Validate choice, success/failure and public intake at 390x844/1280x900, light/dark,
including keyboard focus and the existing paired hover tokens.
## Chronic-dehydration enrollment confirmation (tasks#101)

Architect contract: preserve the existing independent emailColors adapter and 16px
inline email styling. `emails/enrollment-confirmation.ts` is the canonical delivery
renderer; the approved source is `emails/templates/enrollment-confirmation.approved.md`.
Only first-name and portal-link substitutions are permitted. Empty or email-derived
names use the approved missing-name greeting. Keep RTL Hebrew paragraphs and signature,
LTR-isolated clickable bare portal URL, and wrapping for long names/URLs. No visible
CTA, preheader, generic unsubscribe footer or test subject prefix may be appended.
The generic CMS preview is not this delivery renderer; use the documented render-only
CLI for this template. Browser preview QA covers 390/1280 and light/dark viewing
contexts; it does not certify third-party email-client dark-mode rewriting.

The central email policy owns the exact type/course/template binding and mandatory
UTC enrollment cutoff. Worker scan and atomic insert/retry claim enforce that binding;
provider boundaries fail closed as defense in depth. Template CMS content cannot
replace the code-pinned approved delivery copy. Existing suppression, visibility,
unsubscribe and delivery idempotency remain mandatory. Waitlist intake is a separate
domain and remains open under this narrow policy; conversion is still disabled.
