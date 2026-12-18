# CMS & Admin architecture — binding implementation contract

Owner: Architect / Codex kod-cms-arch. Decision date: 2026-12-18.
Status: implementation contract for review; this PR changes documentation only.
Baseline: `develop` at `f9260fc6105910aeb78d207083eea25218b42b0d`.
Classification: [automatic], reversible documentation work. No deployment, merge,
live database access, provider calls, or content publication is authorized here.

## Authority and scope

The four decisions below are locked. Every implementation PR targets `develop`
and cites its phase and acceptance evidence. An exception requires a revised
architecture decision before code. Preserve the existing visual language,
Hebrew typography, shared tokens, and RTL contracts in `docs/DESIGN-SPEC.md`;
this document owns CMS data and behavior, not a redesign. Existing learner
access, preview isolation, payment reconciliation, and consent evidence remain
binding. No new Hebrew UI/course/survey wording is approved by this document.
Copy existing approved bytes; keep placeholders unpublished until approved.
Never commit `NEW-STRINGS.md`.

## Inspected baseline and concrete gaps

| Area | Source and current behavior |
| --- | --- |
| Registration | `collections/index.ts`: courses have `state`, `interestFormOpen`, catalog fields, embedded survey fields and Grow fields. Course/lesson deletion is admin-enabled. Publication already checks lesson readiness. |
| Site content | `site/collections.ts`: pages, menus, systems and journeys have Payload drafts, 30 retained versions, and denied delete; there is no archive field. Page/entry images are validated external URL text. Menus already own some footer copy. |
| Articles | `site/articles.ts`: immutable manually supplied numeric `sourceId`, required HTML `body` textarea, sanitized output, upload-backed hero/assets. `site-article-media` has `sourceKey`/`sourceHash`, public reads and no alt field or archive. Updates invalidate the seed hash. |
| Surveys | `surveys/collection.ts`, `surveys/postgres.ts`: before/after fields live on courses. Responses snapshot questions/answers, unique `(user,course,stage)`, with preview provenance. First real non-test answer freezes configuration; after questions can inherit before questions. Admin reports live in the course survey component and `admin/course-overview.ts`. |
| Payments | `grow/collection.ts`, `grow/intake.ts`, `grow/notification.ts`: course token hash identifies a course; bounded parsed receipts enter an idempotent inbox; transactional processing checks paid status, expected minimum sum and optional page ID, then enrolls and queues approval. Existing verification accepts sums at least the expected sum, not exact equality. |
| Three-way price | `courses.growExpectedSum/growPageUrl` drive payment; `site-journeys.copy.priceLabel` drives the journey body; `landing/site.ts` hardcodes `520 ₪`, also used on consent and as journey seed price in `site/journey.ts`. |
| Landing | `landing/site.ts`: fixed slug/routes, SEO, safety version/text, dates/cutoff, WhatsApp and fail-open `REGISTRATION_OPEN`. `landing/consent.ts` resolves the fixed course and saves wording snapshots before returning its URL. Screening config/routes are separate and must retain fail-closed checks. |
| Missing editing | `landing/interest-copy.ts` contains placeholders; `site/brand-links.ts` contains social/contact links; fixed journey rendering is in `app/(landing)/courses/masa-banishima`. |
| Storage / database | `storage/s3.ts` already attaches R2 to `media` and `site-article-media`. `payload.config.ts` registers collections/endpoints, Lexical, migrations, and currently sets survey-response relationship deletes to cascade. |
| Admin / CI | `payload.config.ts` includes course overview, students, unpaid consent, email preview and related endpoints. `.github/workflows/pr-checks.yml` runs lint/typecheck/unit/disposable-DB smoke and article/layout QA. |

Inspection is source-only. Live data counts, provider configuration, R2 object
inventory, and historical price discrepancies are unverified and must be checked
by the migration gates below; this spec does not assert their live values.

## 1. Draft and archive lifecycle; no destructive delete

**Decision:** remove content through draft/unpublish or archive only. Never hard
delete articles, site pages, menus, systems, journeys, courses, lessons, `media`,
or `site-article-media`, including bulk actions, REST, GraphQL, Local API,
imports, scheduled jobs and replacement uploads.

Add a shared lifecycle field group to those collections:

| Field | Type / invariant |
| --- | --- |
| `archivedAt` | Nullable UTC timestamp; null means active. Indexed. |
| `archivedBy` | Nullable users relationship, server-assigned admin actor. |
| `archiveReason` | Optional bounded text, visible to admins only. |

Keep Payload `_status: draft|published` for existing versioned collections and
`state: draft|published` on courses/lessons. Archive is orthogonal, never an
invented third Payload `_status`. Media have archive metadata without exposing
arbitrary public drafts. Archive stores existing publication state; restoring
clears archive metadata and forces site editorial content to draft; courses retain
their learner-release state, and lessons stay unpublished until explicitly released
(media restore stays
unlisted until explicitly reused). Restoring does not reopen checkout or
reactivate survey assignments automatically. IDs, paths, slugs, references,
versions, response history and payment records are retained. Course archive/restore
never changes learner-release `state`: marketing lifecycle is independent, so an
ordinary enrolled learner retains published course, attachment and progress
access through both transitions. Explicit lesson unpublication remains separate.

Enforce `delete: () => false`, a shared `beforeDelete` guard even for Local API
`overrideAccess`, and removal of delete controls. Add database BEFORE DELETE
rejection triggers on the protected root tables as defense against direct SQL;
no app role may disable them. Do not blanket-trigger Payload internal version
pruning tables: ordinary 30-version retention remains supported. Audit history
and financial/survey snapshots have separate append-only retention and must not
be mistaken for disposable Payload versions. No migration down path deletes
retained content or evidence. An exceptional legally required erasure is a
separate approved operation, outside this content workflow.

Public queries require published AND `archivedAt IS NULL`. Apply this in shared
access helpers and SQL visibility, direct-by-ID routes, site search, related
articles, sitemap, navigation and catalog projections. Draft previews require
existing explicit capability and authentication, including authorized enrolled
learner preview under the current visibility policy; never shared-cache them. Archived public pages
return 404 and leave sitemap/search; no automatic redirects or slug reuse.
Archive of a course hides marketing and closes new checkout while preserving
existing enrolled learners' access under the existing enrollment policy.
Archiving a lesson explicitly unpublishes that lesson without cascading to its
course or deleting progress. These two access rules need separate tests.

Media archive means unavailable for new selections. If a published document
still uses the object, reject archive and show its references; draft references
remain intact. Block referenced archive, rather than silently breaking images.
Direct media delivery must enforce archive policy, including CDN/cache paths:
keep referenced objects active, invalidate public projections, and do not claim
that hiding a collection row revokes a previously public R2 URL. Media replacement
creates a new immutable object key, retaining prior bytes and version references;
never invoke adapter cleanup that deletes an old object. R2 lifecycle policies
must not expire retained objects. No file purge or bucket change in this task.

## 2. Standalone surveys with immutable published revisions

**Decision:** survey identity, immutable definition and placement are separate.
Payload document versions alone are insufficient for response evidence.

| Collection / change | Exact logical fields and constraints |
| --- | --- |
| `surveys` | `id`, immutable unique `slug`, `title`, `archivedAt/By/Reason`, nullable `currentRevision` relationship, Payload drafts. Admin CRUD except delete. |
| `survey-revisions` | `survey` required FK; integer `revision` >= 1; `status: draft|published`; `title`, `intro`, `thanks`, `submitLabel`; `questions` validated structured JSON using existing scale/choice/text schema plus stable `questionId` and optional explicit `comparisonKey`; `schemaHash`, `publishedAt`, `publishedBy`, nullable `legacySnapshotKey`. Unique `(survey,revision)` and unique non-null legacy key. |
| `survey-assignments` | immutable unique `key`; required `survey`, pinned published `revision`; `targetType: course|lesson|standalone`; nullable `course`, `lesson`, `standaloneSlug`; `stage: before|after|custom`; `enabled` default false; `required` default true; nullable `opensAt`, `closesAt`; `audience: enrolled|authenticated`; archive metadata. |
| `survey-responses` additions | required-after-backfill `assignment`, `revision`, `definitionHash`, `submittedAt` nullable for skips, `status: submitted|skipped`, immutable `contextSnapshot`, server-only `legacyCourseStage` boolean default false; expand response `stage` enum to `before|after|custom`; retain `id`, `user`, legacy `course`, `stage`, `questions`, `answers`, `preview`, timestamps byte-for-byte. `course` becomes nullable for standalone; add uniqueness `(user,assignment)` after reconciliation. |

Assignment CHECKs: course target requires course only; lesson requires lesson
and its course, verified server-side; standalone requires unique standaloneSlug
and no course/lesson. `opensAt < closesAt` when both set. Revision must belong
to the same survey. Unique active course/stage or lesson/stage assignment; use
partial database indexes. Custom assignments use their unique key, not stage
alone. Existing one-response behavior remains; retakes require a future explicit
attempt model, not an accidental uniqueness relaxation.

A published revision is immutable from its publication, including wording,
labels, order, options, scale bounds, required flags and thank-you text. Fork to
a new draft to edit, validate and publish atomically. Updating assignment
revision affects only future first responses: the server issues an assignment
and revision reference, rechecks it on submit, and rejects stale submissions
with a refresh requirement. Existing responses always resolve their pinned
revision and original snapshot. Concurrency locks serialize publish/rebind and
submission so neither silently changes the definition underneath a response.
Never edit response answers from Admin; corrections are append-only audit notes.
Preview/test responses remain excluded from freezes, baseline reports and events.

For authenticated standalone surveys, use `/surveys/[standaloneSlug]` and the
same server-side submit service. No anonymous response identity or public response
listing is introduced. Course assignments require enrollment and course visibility;
lesson assignments additionally require visible lesson access. Survey selection
in Course/Lesson Admin is a relationship picker, with safe create/fork links.
Opening/closing follows assignment schedule, not lesson completion unless an
explicit future policy is approved. Preserve before-required skip/gating behavior,
after enablement, report pairing and existing domain-event idempotency keys.
Rebinding to a new revision never resets completion for an existing assignment.

Admin gets a Surveys list with revisions, placements, response counts and an
admin-only response detail/CSV endpoint. Filter by survey, revision, assignment,
course, lesson, stage, date and preview provenance; default excludes preview/test.
Reuse existing report eligibility/comparison functions. Pair only compatible
scale questions using explicit keys, preserving legacy matching during migration;
never aggregate changed scales under a shared label. CSV columns include response,
assignment and revision IDs, schema hash, context, timestamps, status, question ID,
label and answer. Quote RFC 4180 fields; neutralize leading spreadsheet formula
characters (including whitespace/control prefixes), stream bounded pages, and
audit export actor/filter/count. PII exports are admin-only, uncached, never in
public logs. Learners can read their own answers only through scoped endpoints.

### Lossless embedded-survey migration

1. Add nullable references/new tables and constraints that allow legacy rows;
   leave embedded fields, responses, indexes and current readers untouched.
2. Produce a read-only manifest per course: every embedded field, including
   disabled flags, all before/after envelope fields, raw JSON, null vs empty,
   `surveyAfterOpensAt`, and resolved default/inheritance behavior. Hash raw
   JSON deterministically without changing arrays, question order or keys.
3. Create deterministic surveys and before/after assignments per course, even
   for disabled definitions. Preserve enabled/required and existing effective
   opening rules; retain `surveyAfterOpensAt` as legacy provenance only, since
   current runtime deliberately ignores it. Resolve empty after definitions to
   the effective before questions while retaining the original raw fields.
4. Create published revisions for each distinct historical response question
   snapshot, plus each current effective before/after definition/envelope.
   Do not assume the first answer represents all historical snapshots. Generate
   stable IDs from legacy position and snapshot identity; preserve original
   question JSON and answer arrays alongside the normalized definition. Unknown
   historical envelope wording is marked unknown, never reconstructed as fact.
5. Backfill response references by course/stage and exact snapshot hash; retain
   skipped rows (`answers IS NULL`), preview/test rows, IDs, timestamps, arrays,
   existing course/stage and events unchanged. Use idempotent legacy keys and
   checkpoints. Any unresolvable reference or collision stops cutover.
6. Compare counts per course/stage/preview/status, all original row hashes,
   answers/nulls and report/skip/gating results. Require zero unmatched rows,
   zero changed original hashes and parity of eligible before/after reports.
   Run twice to prove idempotency on disposable fixtures, including divergent
   historical snapshots and inherited after questionnaires.
7. Under a bounded write fence or transactional dual-write service, catch up
   inserts, validate references, then switch reads/writes behind one flag. Keep
   old `(user,course,stage)` uniqueness as a partial unique index for non-null
   legacy course before/after rows; add `(user,assignment)` uniqueness. Persist
   `legacyCourseStage=true` only on migrated responses and writes through the
   legacy-compatible course before/after assignment service. The exact retained
   unique-index predicate is `WHERE legacy_course_stage IS TRUE AND course_id IS
   NOT NULL AND stage IN ('before','after')`; all lesson, standalone and custom
   responses set false. Lesson responses retain their owning course for reports
   and use their assigned stage; standalone uses null course; custom uses the new
   custom enum. Neither context nor absence of a course infers legacy eligibility.
   Test one migrated course-before response plus two distinct lesson-before
   assignments in that course, allowing all three and rejecting per-assignment replay. Remove
   survey-response FK cascades in `payload.config.ts` and migrations; use RESTRICT
   for survey/revision/assignment/user/course evidence relationships.
8. Leave embedded fields read-only and preserve their columns. Rollback switches
   readers back only while legacy-course writes remain mirrored; new standalone
   data is retained and its routes disabled, never squeezed into legacy fields.
   No drop/delete migration is part of these phases.

## 3. One commercial source and generic course pages

**Decision:** courses own commercial identity via one `commerce` group. Site copy
and catalog entries are projections, never independent commercial authorities.

| Course field | Contract |
| --- | --- |
| `commerce.priceMinor` | Required for paid open registration; integer agorot 1..9,999,999,999; no float arithmetic. Zero/free uses separate coupon/access flow, never a fake Grow success. |
| `commerce.currency` | Fixed enum `ILS` initially. |
| `commerce.growPageUrl` / `growPageId` | HTTPS URL with no credentials, approved Grow host allowlist; nonempty page ID for open paid checkout. Admin-only URL read; public pages expose local consent route only. |
| `commerce.revision` | Monotonic server-assigned integer on commercial changes, used in checkout evidence. |
| `commerce.registrationMode` | `closed|interest|open|scheduled`, default closed. |
| `commerce.opensAt/closesAt` | Nullable UTC instants; scheduled requires both, opens < closes; server interval `[opensAt,closesAt)`. |
| `schedule` | `datesAnnounced` false default, `startsAt`, `endsAt`, `introEveningAt`, `introEveningCutoff`, IANA `timeZone` default `Asia/Jerusalem`. Validate order; store instants, render timezone/DST correctly. |
| `landing` | `enabled` false; `template: generic|legacyJourney`; hero/title/lead, structured sections/FAQs, media relationships, SEO title/description/shareImage, `consentRevision`, `screeningPolicy` reference if required, optional course WhatsApp URL. |

Keep `growWebhookTokenHash` hidden server-only at course level; do not duplicate
or reissue callback secrets in this refactor. One `resolveCourseOffering(course,
now)` domain service returns display price, local CTA, effective registration
state and readiness errors. Use the same resolver for catalog, generic landing,
legacy journey, consent GET/POST and coupon eligibility. Format price with
`Intl.NumberFormat('he-IL', {style:'currency',currency:'ILS'})`. Remove editable
`site-journeys.copy.priceLabel`, hardcoded `landingPriceLabel` and catalog status
as authorities; retain raw old copy in the migration manifest. Existing catalog
`display` remains a visibility choice, but `status`/CTA derives from offering.

Paid checkout opens only if landing is published/enabled, course is not archived,
registration mode/time permits, price/page/consent are valid, and any screening
policy is satisfied. Keep learner course `state`/lesson readiness independent:
a published marketing landing can accept registrations for a course whose lessons
are not yet released; it must not grant lesson access early. Default incomplete
courses to closed. A deployment emergency switch may force registration closed
only, never open it or override Admin schedules. Retire fail-open
`REGISTRATION_OPEN` after explicit migration reconciliation. Cache invalidation
must cover offering edits, archive and scheduled boundaries; POST always reads
fresh server state even if an ISR page is stale.

### Generic routes and payment boundary

Create reusable `/courses/[slug]`, `/courses/[slug]/consent`, `/consent/submit`,
`/welcome`, `/interest` and policy-based screening routes beneath that course.
Reserve existing special routes and preserve legacy URLs. The fixed journey
layout may remain selected by `legacyJourney`, but consumes the same offering,
consent and checkout services. No course-slug branches in verification logic.
An admin can create a new course, configure landing/offer/approved consent and
Grow connection, preview, then explicitly enable it without any code/deployment.
The current interest form's explicit approval requirement remains applicable.

Add server-only `checkout-intents`: UUID `id`, course FK, commercial revision,
`priceMinor`, currency, expected page ID, immutable consent revision/snapshot FK,
optional screening record FK, normalized login email, created/expires timestamps,
status `created|paid|expired|review`, nullable payment FK. Consent POST validates
CSRF/origin, rate limits, fields, current offering, consent revision and screening;
records consent plus intent transactionally, then redirects to the server-owned
Grow URL. Never accept amount, course ID, page URL, screening approval or wording
from browser claims. Marketing remains separate explicit opt-in and never
promotes `users.marketingConsent` from public payment evidence.

Correlate a new intent only using a provider-supported, round-tripped opaque
reference configured and verified in disposable integration fixtures. Do not
assume Grow supports arbitrary metadata. Until correlation is demonstrated,
new generic paid checkout stays disabled; legacy authenticated callbacks retain
their current token/page/amount verification path. Never match payment to intent
by email alone. Ambiguous/missing references go to review, never automatic access.

Webhook processing keeps token-hash verification, bounded parsing, receipt paid
status, provider transaction uniqueness, inbox idempotency, transactional locks,
learner-disabled/admin-account rejection, retry audit, approval outbox and refund
policy. For correlated checkout, validate course, pinned page ID and integer
minor-unit sum against the immutable intent; preserve the current minimum-sum
rule (`received >= expected`) explicitly. Reject malformed/negative/precision
errors. Historical callbacks without an intent use the course's migrated offer
and existing review rules; record verification version and evaluated threshold
on payments. Do not retroactively reevaluate settled payments after price edits.
An expired intent with a valid paid receipt is retained for review; no silent loss
or auto-enrollment. Add server-owned `commerce.verificationPolicy: legacyGrandfathered|intentRequired`,
`intentRequiredAt` and immutable policy-history rows (course, effective timestamp,
commercial revision, policy, expected page/price and consent/screening provenance).
New courses default intentRequired; only a reviewed migration manifest may mark
an existing course legacyGrandfathered. Switching to intentRequired is irreversible
in ordinary Admin and never inferred from missing metadata. Under intentRequired,
a missing/ambiguous reference always means review even with valid token/page/sum.
For late legacy payments, automatic reconciliation is allowed only for a previously
persisted inbox received before the cutover or a receipt whose provider-verified
transaction timestamp and page identity match the recorded grandfathered interval.
A browser/client-supplied timestamp is insufficient; if the provider cannot prove
this classification, retain the receipt for explicit audited review. Pin the
applicable legacy threshold/page and available consent/screening evidence to the
policy-history revision; unknown evidence stays unknown, never backfilled as approval.
Existing grandfathered mode remains an explicit bounded compatibility policy;
new generic checkout cannot select it. Test valid-token/page/sum missing-reference
receipts after cutover cannot enroll, and eligible late legacy receipts reconcile.
Registration closure blocks new intents, not reconciliation
of previously accepted legitimate payments. Coupon redemptions retain their own
transactional eligibility, course scoping and evidence; no lowering a global
expected price to accommodate one coupon. Browser welcome/redirect never proves
payment or grants enrollment. Screening URL secrecy is not a substitute for
server-side policy checks at consent and verification.

### Commercial migration

Add nullable groups and a migration journal; mirror legacy writes until cutover.
Convert decimal `growExpectedSum` to agorot using decimal string arithmetic;
reject excess precision/missing sums, never round. Copy URL/page ID and retain
token hash. Snapshot all three price representations and their hashes; report
mismatches for explicit admin reconciliation. The verification amount is the
candidate authority, but do not silently publish a changed price. An unresolved
course stays closed under the new path. Seed registration/dates from explicitly
captured effective config, not an assumed environment default; preserve original
flags and cutoff in the journal. Make a reader-parity report and close new
checkout during the brief commercial switch. Keep old columns read-only,
with temporary compatibility projections derived from commerce; no dual editable
source. Backfill and rollback never change historical payments/consents or trigger
provider approvals, email, enrollment or coupon redemption.

## 4. Complete Admin editing and authoring

| Existing source | New owner / schema |
| --- | --- |
| `landing/interest-copy.ts` | Versioned singleton `site-settings.interestCopy`, with all current keys: title, lead, nameLabel, emailLabel, phoneLabel, optionalMarker, submit, success, error, rateLimited, honeypotLabel, skipLink, brandName; nullable per-course overrides. Preview missing/placeholder values; block opening an interest form until resolved and approved. |
| Safety and consent in `landing/site.ts` | `consent-policies` identity/slug and immutable `consent-policy-revisions`: policy FK, unique revision, wording, wordingVersion, safety text, separate marketing wording/version, approvedAt/By, publishedAt/By. Course points to a published approved revision. Existing consent rows keep exact wording/version snapshots; never rewrite them when policy changes. |
| SEO, WhatsApp, dates and flags | Typed course `landing` / `schedule` / `commerce` fields above; global defaults from versioned site settings. Canonical derives from trusted origin plus immutable course route, not editor-supplied arbitrary origin. |
| `site/brand-links.ts` / footer | Versioned singleton `site-settings`: `socialLinks[] {key,icon enum,label,href}`, `contactEmail` admin restricted, `whatsAppUrl`, `footerMenu` relationship, default SEO. Retain `site-menus` ownership of footerTitle/footerText/copyright and footer links; no second editable footer copy. Validate protocols and allowlisted WhatsApp destinations. |
| Site page/entry/system/SEO images | Add `imageSource: external|upload`, nullable `imageMedia` upload relationship to `site-article-media`, retain legacy `image` URL, imageAlt/imageCredit overrides. Exactly one active source; image dimensions and responsive URLs come from adapter metadata. Apply same reference shape to catalog/landing/share images. |
| `site-article-media` | Add `alt` text, `decorative` false, `credit`, archive metadata, immutable storage-key provenance. Nondecorative images require nonblank alt on publication/use; decorative requires empty alt. PDFs use descriptive label, not invented image alt. Editors can upload to existing R2 adapter directly from pickers. |
| `site-articles` | Add `bodyFormat: legacyHtml|lexical`, nullable Lexical `bodyRichText`; retain original `body` HTML and assets read-only for legacy rows. Server-generated immutable `sourceId`; source/import metadata restricted to trusted importer. |

Implement singleton settings as a versioned collection with a unique fixed key,
not multiple competing globals. Draft/published/archived rules apply and admin
reads must not cause draft data to leak through public fallback. Seed exact
existing copy internally without printing contact values, invite links or raw
configuration. Existing approved wording is preserved; no automatic approval of
placeholder text or replacement translations. Record approval actor/reference
for legal and learner-facing wording; only explicitly approved revisions can be
activated. An ordinary content edit cannot rewrite earlier consent evidence.

Allocate article source IDs from a PostgreSQL sequence initialized above the
largest existing sourceId (ceiling 9,999,999,999); reserve imported IDs under a
transaction/advisory lock and advance the sequence safely. Never use `max+1` per
request. Existing IDs/routes do not change; reject exhausted range, collisions
and attempts to edit permanent IDs, including draft saves. `sourceKey` for new
uploads is likewise server-generated (UUID namespace); preserve imported keys.

New articles default to the existing global Lexical editor with reusable heading,
paragraph, list, link, table, image/upload, caption and RTL controls. Render through
an allowlisted serializer and the same sanitization/security policy as legacy
HTML; no arbitrary script/embed/style nodes. Preserve imported HTML byte-for-byte;
conversion is an explicit preview-and-accept operation storing both original and
structured result, with text/link/media/table parity evidence. Failed conversion
keeps the original renderer and an actionable admin warning. Never force authors
to type HTML or auto-convert all historical articles. Contextual image alt overrides
win over media defaults; draft missing-alt warnings become publication blockers.

R2 keeps existing adapter, MIME/8 MiB limits and nosniff headers. Validate actual
file signatures, block executable/SVG/HTML uploads and remote-fetch SSRF, enforce
admin upload access, and use immutable randomized keys. Retain local fixtures;
no production bucket credentials in browser bundles, payloads, logs or docs.
External URL mode retains the existing image host validation; uploads do not
need to masquerade as Unsplash/Pexels URLs.

## Cross-cutting security and migration acceptance

- Disabled users fail admin checks. All mutation/export endpoints authenticate and
  authorize server-side; `overrideAccess` is permitted only inside narrowly scoped,
  preauthorized services. Public projections explicitly select safe fields; never
  serialize whole course, consent, screening, payment or response documents.
- Draft/archived content and future revisions cannot escape through REST, GraphQL,
  Local API wrappers, SQL reports, populated relationships, preview URLs or caches.
  Public schemas must never expose Grow tokens/URLs or sensitive survey answers.
- Preserve append-only audit events for publish/archive/restore, revision rebinding,
  commercial edits, export and migration checkpoints; store actor, record IDs,
  old/new hashes, timestamp and operation ID, with restricted PII access.
- Migration commands support dry-run, bounded batches, deterministic keys, resumable
  checkpoints, transactional writes and collision failure. No runtime mail/provider
  side effects. Run only on disposable data until the separately authorized rollout.
- Verify original source/response/consent/payment/media IDs and hashes, FK reachability,
  counts and object-reference integrity before/after. Record aggregate evidence only.
  Retain manifests in restricted storage, not Git or public CI artifacts.
- Expand schema, backfill, validate, switch, then deprecate reads; never drop old
  columns/objects in these phases. Rollback changes selectors and feature flags,
  preserves new rows, and disables unsupported new flows rather than losing data.
- A fresh independent Codex session reviews each implementation head; a Security
  Manager records reviewer, exact SHA and CLEAN verdict before any merge. CI green
  alone is insufficient. Main/prod, outside-team messages, purchases, publication
  and deletion stop for approval unless specifically already approved by Aharon.
  Pass this rule to every delegated bot. No stage/prod operations in this spec task.

## Phased PR plan on develop

This architecture PR is Phase 0 and is not one of the six implementation phases.
Each phase is one focused PR unless a reviewable mechanical schema split is needed;
such splits retain the phase's gates and dependency order.

| Phase | Scope / dependency | Required exit evidence |
| --- | --- | --- |
| **1 — lifecycle foundation (ready now)** | Shared archive fields/helpers/actions, denied delete plus hook/DB guard, public read/SQL filters, media reference guard and immutable replacement keys across the collections in decision 1. Expand migration only, no automatic archive of existing rows. Depends only on this spec. | Admin/public/disabled/preview permission tests; REST/Local API/direct-SQL delete denial; archive/restore and references; existing enrolled and authorized-preview course/lesson/attachment/progress access through archive and restore; published-vs-draft cache/search/sitemap checks; replacement bytes retained. |
| 2 — standalone survey model and migration | New survey/revision/assignment tables, response references, dry-run manifest/backfill/compatibility adapter; remove response FK cascades; retain legacy UI/readers until parity passes. Depends on 1. | All-row hash/count parity, skip/preview/test/inherited/divergent fixtures, idempotency, course-plus-multiple-lesson assignment uniqueness, concurrent-submit cutover, rollback rehearsal. |
| 3 — survey Admin and runtime | Relationship pickers, immutable revision fork/publish, generic learner route, scoped submission/report/export services, compatibility event/report adapter. Depends on 2. | Version/stale/rebind race tests, authorization/IDOR, CSV injection, existing report and gating parity, standalone/lesson fixtures. |
| 4 — offering and generic checkout | Course commerce/schedule/landing model, resolver, intents, dynamic landing/consent/screening/payment routes, Grow verification adaptation, three-way price reconciliation. Depends on 1; shares survey primitives only where needed, no forced survey completion. | New synthetic course needs no code; price parity, schedules/DST/closure races, provider correlation proof, wrong sum/page/course, missing-reference downgrade denial, grandfathered late receipts, duplicate/refund/disabled-user/coupon regressions, consent snapshots and rollback. |
| 5 — settings and approved copy | Versioned settings and consent-policy revisions, seed/override migration, footer/social/interest/SEO/WhatsApp editing; replace runtime constant consumers, unify footer ownership. Depends on 4's landing contract. | Exact copy/snapshot parity, unpublished/placeholder block, approval checks, public projections, cache invalidation; new approved consent applies only to new intents. |
| 6 — media and article authoring | Shared upload/external reference fields and R2 pickers, alt/credit, source-ID sequence, Lexical authoring and explicit legacy conversion. Depends on 1 and 5's shared projections. | Concurrent IDs/import collisions, rich-text XSS/table/RTL/accessibility, alt publication guard, signature/MIME/reference/replacement tests and lossless conversion fixtures. |

Phase 1 starts with changes in `site/collections.ts`, `site/articles.ts`,
`collections/index.ts`, `content/visibility.ts` and their readers, a shared lifecycle
module, additive migration registration and `payload-types.ts`. Inventory every
writer and media adapter replacement path before enabling archive controls. Its
PR excludes standalone surveys, pricing, copy moves, redesign and historical data
mutation. Acceptance is binary: content cannot be hard-deleted through any covered
path; active published behavior remains unchanged until an explicit archive.

For each UI phase, add real-user QA steps to `/srv/ops/qa` through a separately
reviewable runner update, and capture 390px/1280px in light/dark RTL using disposable
fixtures. Run relevant unit/integration tests alongside changes and full required
CI. Never use protected staging courses/users/registrations, real coupons, cron,
backup jobs or live provider actions as test fixtures. Documentation-only Phase 0
requires diff/contract review, email audit and green PR CI; screenshots are not
applicable. Do not merge this architecture PR as part of this task.
