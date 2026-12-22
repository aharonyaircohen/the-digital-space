# Admin offering and waitlist synchronization

The saved-course **Offering and waitlist** panel is an English, LTR Payload action for enabled administrators. It confirms one course-level transition, leaves paid registration unavailable, preserves cohort overrides and enrollments, and sends no messages. A repeat is a successful verification without changing course/policy timestamps, revisions, history or retained evidence. Each success, including a no-op, has a transactional audit.

## Boundaries

- `admin/course-reconciliation-endpoints.ts` owns session authorization, origin enforcement, admission, bounded JSON parsing and sanitized HTTP responses. The server requires an exact explicit `SERVER_URL` matching `WAITLIST_ORIGIN`; POST requires that Origin and `Sec-Fetch-Site: same-origin`. Existing Payload CSRF configuration remains in place.
- `offering/admin-sync-contract.ts` contains the browser-safe DTO, copy and strict body schema. Route-ID validation stays server-side.
- `offering/admin-sync.ts` owns coherent status reads and the single transaction: course, journal, approved evidence, policy, configuration and cohort locks; version check; reviewed reconciliation when required; shared waitlist transition; success audit; commit.
- `reconcileOfferingOnConnection` and `setModeOnConnection` retain persistence rules in their existing stores. Their pool wrappers preserve standalone behavior, including reconciliation repeat rejection. The existing rate store accepts an optional window; the new endpoints use 60 requests per administrator per minute.
- `offering/approved-manifests.ts` reads immutable, course-bound, attributable reviewed evidence. The additive migration and local schema register the same table, checks and guards. There is no Payload collection, HTTP writer, inferred configuration, approval button or manifest editor. Preparing evidence remains a separate authorized review process.

GET `/admin/api/course-reconciliation/:id` returns status without domain changes or sensitive evidence. POST accepts exactly `{slug, expectedVersion}` and returns `{ok:true, changed, status}` after commit. A stale version succeeds only when the target is already fully satisfied. Malformed route/body input returns 400, matching the implementation task's explicit HTTP contract; unsupported media, oversized bodies, authorization, conflicts, admission and outages have distinct fixed English responses and private headers.

## English-only Admin release boundary

`admin/english-presentation.ts` adapts collection presentation without changing the original collection definitions or stored public/learner content. Native labels/options and record identifiers are English. Multilingual content editors are replaced with English placeholders, and a dedicated native settings-save boundary excludes their fields and descendants from submitted form data, including keyboard saves. Only saved Courses and Users retain operational settings editors; other document editing workflows are excluded. Explicitly classified English-safe course slugs and user phone fields retain native inputs. Public course preview links remain external to Admin. Unconverted multilingual dashboards, content actions and preview screens are not registered in this compliant release. Lifecycle controls and the course-interest CSV export retain their existing behavior with English presentation. Native create, version-history and media views are also excluded because they can render untranslated content outside field components. This intentionally restricts those Admin editing workflows until a separate English-safe content workflow exists; API and public/learner behavior remain intact.

The new action stays in its own UI module; Courses only registers its UI field. No public palettes, copy modules, RTL styles or SQL enter the component. Native Payload buttons, pills, confirmation modal, focus restoration and live feedback provide the interaction.

## Local verification

Use Node **24.22.3**, existing repository dependencies, and the established Playwright installation in `/srv/ops/qa`; do not install dependencies in a job folder. Tests require an owned disposable loopback PostgreSQL database `admin_reconcile` on port `55481`, an app on `127.0.0.1:8871`, `APP_ENV=local`, `EMAIL_SENDING_ENABLED=false`, matching `SERVER_URL`/`WAITLIST_ORIGIN`, activation settings and a private `ADMIN_RECONCILIATION_EVIDENCE` directory. They refuse other database/origin identities. Synthetic IDs start above 31000 and never use protected real fixtures. Fixtures and evidence are retained.

Run the bootstrap and PostgreSQL scripts through `payload run`, start the local app, then run `node tests/admin-reconciliation-http.mjs`. The PostgreSQL proof exercises actual triggers, concurrent absent-policy insertion, stale settings, drift repair, immutable evidence, standalone repeat rejection, bounded locks and rollback at policy/audit failure points. The HTTP proof goes through real Payload routing and sessions. Run browser QA with:

```sh
npx --prefix /srv/ops/qa --no-install playwright test tests/admin-course-reconciliation.spec.ts --workers=1
```

Browser QA covers pending reconciliation, keyboard confirmation/cancel, committed success, reload/repeat, dirty forms, actual native settings saves with protected root/group/JSON content omitted and unchanged, English login denials, real conflict/retry, missing prerequisites, Admin navigation and learner invisibility at 390/1280 in light/dark. It inspects visible text, form values and accessibility attributes for Hebrew, checks LTR/overflow, captures screenshots and blocks all external traffic. It preserves Hebrew-backed course content. The matching installed runner is `/srv/ops/qa/admin-course-reconciliation.cjs`.

Also run unit tests, typecheck, lint and build. A local production-mode build requires the existing explicit `PAYLOAD_LOCAL_BENCHMARK=1` safety switch. No merge or deployment is part of this implementation. Independent review and the staging release gate remain mandatory before any later release.
