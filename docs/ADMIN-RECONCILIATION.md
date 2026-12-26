# Admin offering and waitlist synchronization

The saved-course **Offering and waitlist** panel is an English, LTR Payload action for enabled administrators. It confirms one course-level transition, leaves paid registration unavailable, preserves cohort overrides and enrollments, and sends no messages. A repeat is a successful verification without changing course/policy timestamps, revisions, history or retained evidence. Each success, including a no-op, has a transactional audit.

## Boundaries

- `admin/course-reconciliation-endpoints.ts` owns session authorization, origin enforcement, admission, bounded JSON parsing and sanitized HTTP responses. The server requires an exact explicit `SERVER_URL` matching `WAITLIST_ORIGIN`; POST requires that Origin and `Sec-Fetch-Site: same-origin`. Existing Payload CSRF configuration remains in place.
- `offering/admin-sync-contract.ts` contains the browser-safe DTO, copy and strict body schema. Route-ID validation stays server-side.
- `offering/admin-sync.ts` owns coherent status reads and the single transaction: course, journal, approved evidence, policy, configuration and cohort locks; version check; reviewed reconciliation when required; shared waitlist transition; success audit; commit.
- `reconcileOfferingOnConnection` and `setModeOnConnection` retain persistence rules in their existing stores. Their pool wrappers preserve standalone behavior, including reconciliation repeat rejection. The existing rate store accepts an optional window; the new endpoints use 60 requests per administrator per minute.
- `offering/approved-manifests.ts` reads immutable, course-bound, attributable reviewed evidence. The additive migration and local schema register the same table, checks and guards. There is no Payload collection, HTTP writer, inferred configuration, approval button or manifest editor. Preparing evidence remains a separate authorized review process.

GET `/admin/api/course-reconciliation/:id` returns status without domain changes or sensitive evidence. POST accepts exactly `{slug, expectedVersion}` and returns `{ok:true, changed, status}` after commit. A stale version succeeds only when the target is already fully satisfied. Malformed route IDs return 400; schema-invalid or malformed request bodies return 422; unsupported media, oversized bodies, authorization, conflicts, admission and outages have distinct fixed English responses and private headers.

## Admin language and content boundary

Admin chrome uses the English-only labels and LTR configuration already supplied by PR #371. Native fields, custom editors, relationships, create/edit/history/media workflows and save behavior remain available. Hebrew and other multilingual record values stay visible and editable. The reconciliation panel and its messages are English and LTR.

The new action stays in its own UI module; Courses only registers its UI field. No public palettes, copy modules, RTL styles or SQL enter the component. Native Payload buttons, pills, confirmation modal, focus restoration and live feedback provide the interaction.

Explicit legacy JSON null is accepted only for an own `verification` key in an object-valued prices snapshot, with all three journal hashes matching schema-valid, course-bound immutable reviewed evidence. Standalone null reconciliation also requires semantic equality of the entire parsed candidate and the approved manifest. Missing keys, malformed containers and non-null invalid prices fail closed. Valid old decimals, including zero, keep their existing standalone contract; the historical amount need not equal the reviewed price. The shared `reconciliationEvidence` helper owns this decision for status and persistence. Reviewed page ownership remains a reviewer responsibility; manifest HTTPS validation and runtime checkout host restrictions differ.

## Local verification

Use Node **24.22.3**, existing repository dependencies, and the established Playwright installation in `/srv/ops/qa`; do not install dependencies in a job folder. Tests require an owned disposable loopback PostgreSQL database `admin_reconcile` on port `55481`, an app on `127.0.0.1:8871`, `APP_ENV=local`, `EMAIL_SENDING_ENABLED=false`, matching `SERVER_URL`/`WAITLIST_ORIGIN`, activation settings and a private `ADMIN_RECONCILIATION_EVIDENCE` directory. They refuse other database/origin identities. Synthetic IDs start above 31000 and never use protected real fixtures. Fixtures and evidence are retained.

Run `./node_modules/.bin/payload run tests/admin-reconciliation-bootstrap.ts`, then `./node_modules/.bin/payload run tests/admin-reconciliation-postgres.ts`, and `node --test tests/admin-reconciliation.test.mjs` for explicit-null success, strict boundary conflicts, standalone candidate binding and transaction rollback. With the disposable database configured, start the local app, then run `node tests/admin-reconciliation-http.mjs`. The PostgreSQL proof exercises actual triggers, concurrent absent-policy insertion, stale settings, drift repair, immutable evidence, standalone repeat rejection, bounded locks and rollback at policy/audit failure points. The HTTP proof goes through real Payload routing and sessions. Run browser QA with:

```sh
npx --prefix /srv/ops/qa --no-install playwright test tests/admin-course-reconciliation.spec.ts --workers=1
```

Browser QA covers pending reconciliation, keyboard confirmation/cancel, committed success, reload/repeat, dirty forms, actual native settings saves and Hebrew title/description editing, real conflict/retry, missing prerequisites, Admin navigation including student and unpaid-consent views, and learner invisibility at 390/1280 in light/dark. It inspects rendered Admin chrome and accessibility attributes, permitting only exact multilingual data values read from the disposable CMS fixture, checks LTR/overflow, captures screenshots and blocks all external traffic. It preserves Hebrew-backed course content. The repository runner is `ops/qa/admin-course-reconciliation.cjs`.

Also run unit tests, typecheck, lint and build. A local production-mode build requires the existing explicit `PAYLOAD_LOCAL_BENCHMARK=1` safety switch. No merge or deployment is part of this implementation. Independent review and the staging release gate remain mandatory before any later release.
