# Courses domain split

Status: Accepted for Phase 1 and reversible Phase 2 survey Admin cleanup (KOD-222, tasks#2, risk:l2 Staging).
Tracking: Issue #2, KOD-221, ask-b6nzob.
Scope: reversible Admin cleanup on `feat/courses-survey-ui-cleanup`; no schema, data or runtime changes.

## Decision and boundaries

Apply **High Scalability + Single Responsibility + Separation of Concerns**, weighed pragmatically against cost vs benefit. Courses should own course identity, learning format, publication and the relationship to lessons. Enrollment, learner access and learning progress remain in their existing domains. Keep a compact, read-only Course overview and course-filtered links to the owning entities instead of multiple editors for the same responsibility.

| Domain | Destination and Course experience | Rollout constraint |
| --- | --- | --- |
| Pricing and registration | Offering owns price, currency, registration mode and windows; PaymentConnection owns provider configuration and server-only credentials. Course shows an effective status summary and filtered links. | Extend existing `offering/` and `grow/` boundaries; new collections are proposed, not present in Phase 1. |
| Marketing and landing | Dedicated landing/catalog configuration owns approved copy, imagery, SEO and publication. Course links to its configuration. | Preserve explicit catalog display and landing behavior, including legacy fallbacks. |
| Cohorts/cycles | A cohort owns dates, time zone and membership for one delivery of a course; Course links to a filtered cohort list. | Introduce only when multiple deliveries justify the entity; keep current schedule storage until then. |
| Waitlist | Existing course waitlist configuration and entries own wording, collection and operations. Reuse the Offering and waitlist panel and course-scoped links. | No opening, syncing or publishing a waitlist in this cleanup. |
| Surveys | Existing definitions, revisions, assignments and responses own survey behavior; Course keeps its read-only survey counts and course-filtered Survey assignments panel. | Live Staging parity PASS recorded below; legacy Course survey editors are hidden with `admin.hidden` while all field storage remains intact. |

## Phase 1: reversible Admin/code cleanup

Hide only `catalog.status`, the legacy root Grow payment URL/expected price/page ID views, and `landing.template` with `admin.hidden`. Keep `catalog.display`, all commerce editors, the Grow webhook connection action and every field definition, validation, access rule, default and persisted option. Remove the unused `legacyRegistrationOpen` helper and its now-unused import; retain the active `legacyOffering` and `legacyCheckoutIsActive` paths. Reuse existing overview/filter-link components; no new abstraction, entity or summary framework is needed for this small cleanup.

Payload Admin chrome is strictly English-only and LTR, including labels, help text, buttons, options and errors. Stored Hebrew/multilingual titles, descriptions, question text and all other CMS values remain visible and editable in their existing content editors. Hidden compatibility fields are preserved, not reinterpreted as English copy. Public site and learner copy are unchanged.

**Zero data loss and zero DB column/table deletion are permanent constraints.** No migration or database write is part of Phase 1. Keep all `courses.survey_*`, `SurveyResponses`/`survey_responses`, `legacy*`, `grow_*` and `grow_webhook_token_hash` completely intact, together with current Payload storage definitions and generated types. Hiding an editor is not authorization to remove its field or historical values.

## Phase 2: prove parity before moving editors

Run the **live staging PR #341 parity check** before changing any `surveyCourseFields` visibility. Record reviewer, exact deployed commit, real existing course IDs, opening/closing/custom assignments, required/skippable behavior, legacy fallback, response/report equivalence and permission outcomes. A PR merge alone does not satisfy this gate. The approved KOD-222 brief records the live Staging PASS on deployed commit `e5f8059`: `GET /admin/api/survey-parity-verify` returned HTTP `200`, `ok:true`, 3 responses, 3 evidence records, 0 changed, 0 unmatched. This is supplied live evidence, not a new verification run by this cleanup. The brief does not enumerate real course IDs, assignment scenarios or the verifier identity; do not infer those details. Chief approved Phase 2 on 23.12.2026 per the task brief.

Phase 2 hides every legacy `surveyCourseFields` editor only at its Courses inclusion, preserving existing Admin metadata via object spread and setting `admin.hidden: true`. `surveys/collection.ts` remains byte-identical, including SurveyResponses, defaults, validation and field storage. Reuse the existing English Survey assignments join (course-filtered, with links to the dedicated collection) and English/LTR Course overview survey counts. No new UI component or abstraction is needed; dedicated Surveys and Survey revisions remain available in navigation. Generated types, migrations, runtime fallback and parity code are untouched.

For commerce/landing, inventory current readers, legacy fallback precedence and approved price/connection provenance. Build read-only comparisons of old and proposed projections on real courses or existing test fixtures. Never create fictional demo courses on staging. No public copy is invented or published.

## Phase 3: incremental ownership transfer

Add entities/relations only where measured usage justifies them. Use additive storage, idempotent backfills with counts/checksums, explicit approval and an audit journal; never overwrite historical source values. Route each write through one domain service and retain a compatibility read adapter. Switch one domain at a time behind an explicit feature gate after matching old/new outputs. Replace its Course editor with a compact English summary and actual course-filtered links only after the destination is usable and access-controlled. Do not ship links to nonexistent collections.

Use course-indexed, paginated queries and batched summaries to avoid N+1 calls as courses and cohorts grow. Retain the modular monolith and existing transaction boundaries: separate services, queues or a generic entity framework have high operational cost without demonstrated benefit here. Keeping embedded schedule/landing/commerce storage temporarily is a reasoned cost/benefit exception, not permission to add unrelated responsibilities to Courses. Revisit cohort extraction when repeat deliveries need independent schedules and membership.

## Validation and release gates

Run typecheck, lint, Courses Admin language/schema contracts, catalog, landing, registration, waitlist and checkout tests. Browser checks cover 1280px light/dark and 390px light, including English/LTR chrome and multilingual authored values. Use an existing local Admin smoke/Playwright harness if an authenticated local edit screen is unavailable; distinguish harness evidence from live staging evidence. Do not point mutation-heavy smoke scripts at staging. Email sending stays disabled. Require an independent security/code review with reviewer, reviewed commit and verdict before any future merge. Phase 2 may commit and push its feature branch; merging requires the independent review and passing gate.

## Rollback

Revert the Phase 2 Courses inclusion mapping to restore legacy survey editor visibility. Revert the Phase 1 code commit to restore its editor visibility and unused helper. No DB rollback is required because no schema or data changes are made. Later phases must keep original storage and a tested compatibility read path; stop rollout on any parity failure.
