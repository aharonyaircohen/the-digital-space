# Admin English / LTR regression

Use only an isolated synthetic local fixture. No real data writes, emails, import confirmations,
archive/refund/requeue actions, webhook rotation or deletes. Keep EMAIL_SENDING_ENABLED=false.
Never use Chrome ports 9222/9223. Stop before external messaging, buying, publishing or deleting
unless the brief records Aharon's approval of that exact action; pass this rule on if delegating.

1. Run `npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run build` in the fixed repo.
2. Run `node /srv/ops/qa/admin-english-only.cjs` with ADMIN_EN_BASE_URL set to an isolated loopback
   fixture, optional synthetic ADMIN_EN_EMAIL/PASSWORD and ADMIN_EN_EVIDENCE_DIR. The runner captures
   390/1280, light/dark, fresh/stale Hebrew preference screenshots. It rejects mutation traffic.
3. Native screens: login, permitted password recovery/reset, denied learner fallback, dashboard,
   navigation/search, relationship picker, read-only create/edit, validation, upload/editor chrome.
   Verify English first paint, `html[lang=en][dir=ltr]`, English native controls and no page overflow.
4. Add exact synthetic authored text nodes to ADMIN_EN_AUTHORED_JSON; never exclude whole screens or
   tables. Specify relevant read-only routes in ADMIN_EN_PATHS_JSON. Inspect every configured collection,
   including hidden metadata via the language unit fixture. The AST regression includes nested fields,
   lifecycle injection and select labels; identifier fixtures guard schema/option values.
5. For each custom feature, mock normal/loading/empty/network/403/conflict/success responses: learners,
   import mapping and preview, enrollments, progress, opening/closing surveys and report filters,
   overview held recording and stale/failed/no-run heartbeat, waitlist/cohort settings and load more,
   unpaid consents, payment consent warnings, email preview/copy plans/suppression/unknown resolution,
   integration retry and archive/restore. Verify hidden data-label, title, placeholder and aria-label.
6. Check keyboard access and horizontal table scrolling at both widths in both themes. Authored Hebrew
   names/titles/answers stay isolated; preview text is dir=auto, email iframe remains Hebrew RTL. Do not
   click destructive or externally effective controls merely to test labels.
7. Language tests compare all 88 public/learner/authored source hashes and three exact rendered email
   output hashes to the pinned baseline, exercise Hebrew import parsing and diagnostic boundaries,
   and verify all persisted field/collection/select identifiers against the baseline. Do not accept
   grep alone. Record any screen/state not exercised as unverified, plus screenshot and log paths.
8. Independent reviewer and security review must record the exact commit before any parent merge.

9. Without a disposable database, run `ADMIN_EN_EVIDENCE_DIR=<job>/shots node
   /srv/ops/qa/admin-english-components.mjs` from the fixed repository (Node 24). This captures
   the real overview states and authored email preview in Chromium at 390/1280 in light/dark,
   checking English chrome, overflow and preserved Hebrew preview content. All network requests
   are mocked. These component screenshots do not certify native Payload screens or database edits.
