# Admin accessibility (KOD-117)

## Scope

This work targets only:

- Seven dashboard “create” entry links on the Payload admin dashboard (collection create routes under `/admin/collections/*/create`), styled for compliant touch/target sizing in both themes via app-owned scoped CSS.
- The learner-facing unauthorized admin page (`/admin/unauthorized` when a non-admin user is authenticated): the “back to learning” link and the default logout button, styled via an app-owned class on the page `<main>`.
- Dashboard breadcrumb dropdown input labeling and the hidden focusable indicator: **blocked by lack of a narrow, supported Payload/public API** (see below). No DOM mutation, no vendor patch, no CSS hiding of focusable controls, and no import from private vendor paths.

All other admin pages and controls remain unchanged. No visible wording changes.

## Files (allowed set)

- `payload.config.ts` (no change required for implemented items)
- `app/(payload)/layout.tsx` (imports app-owned accessibility CSS)
- `app/(payload)/admin/[[...segments]]/page.tsx` (adds `admin-unauthorized` class for the unauthorized shell)
- `app/(payload)/admin/importMap.js` (regenerated if components change; none changed in this iteration)
- `app/(payload)/admin/admin-accessibility.css` (new, scoped)
- `app/(payload)/admin/_components/dashboard-accessibility.tsx` (not added; no supported boundary proven)
- QA/verification files per plan (`ops/qa/chi9-admin-accessibility.*`, `tests/admin-accessibility.test.mjs`) — **to be added/verified as part of test work**

## Supported API evidence (dashboard breadcrumb / ReactSelect)

Observed in the installed Payload 3.94.2 stack (per plan/discovery notes):

- The dashboard breadcrumb dropdown is owned by `@payloadcms/next` internal component `DashboardBreadcrumbDropdown` (`.../views/Dashboard/Default/ModularDashboard/DashboardStepNav.js`). Its `ReactSelect` usage does not accept/apply an `inputId`, visible label wiring, or custom `Input`/`DropdownIndicator` components through a verified app hook.
- `@payloadcms/ui` exports `ReactSelect` which supports `inputId` and custom components in general, but there is **no verified configuration path** from app code into that internal breadcrumb dropdown instance.
- Public top-level boundary mentioned in plan: `admin.components.views.dashboard.Component` in `payload.config.ts`, with `DefaultDashboard` exported from `@payloadcms/next/views`. An app-owned dashboard view can replace the dashboard view, but replicating the full modular dashboard (widgets, permissions, preferences, breadcrumb edit/reset behavior) only to change two attributes is not an acceptable narrow fix and risks regressions. The plan forbids copying the modular dashboard implementation for this.

### Options considered (documented, not implemented)

1. **Custom dashboard view (`admin.components.views.dashboard.Component`) wrapping `DefaultDashboard`** — does not reach inside `DashboardStepNav`/`DashboardBreadcrumbDropdown` to change the select’s `inputId`, label association, or indicator focusability without forking internals. Not supported/narrow.
2. **DOM/observer-based mutation in the app** — forbidden by plan (“Do not mutate rendered DOM via selectors/observers…”).
3. **CSS hiding of focusable controls or vendor edits/imports of private files** — forbidden.
4. **Upstream-supported prop/component hook or approved dependency upgrade** — not present/verified in the current stack; would require an explicit scoped decision outside this change.
5. **Full dashboard ownership (fork/replace modular dashboard)** — out of scope for this narrow a11y fix.

**Current status:** dashboard label and hidden focusable indicator items are **blocked** pending a supported upstream/app hook. Safe target-size fixes are implemented where in scope (unauthorized shell; dashboard create links via scoped CSS). Any regression tests for those blocked items must not be “manufactured green” by omitting controls.

## Verification notes

- Axe: use pinned installed axe-core 4.14.1 in the QA toolchain as specified by the plan; run WCAG 2.0/2.1/2.2 A/AA and report best-practice separately. Do not suppress rules.
- Compare against the recorded before/after evidence workflow described in the plan (60-cell matrix context). This document must be updated if a supported hook becomes available.

## Unavoidable new hidden strings

Prefer reusing existing translations (e.g. `general:dashboard`) if a supported integration allows it. No new visible strings were added. Any unavoidable hidden-only string (if later enabled via a supported API) must be listed here before merge.
