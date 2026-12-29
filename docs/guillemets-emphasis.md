# Visitor emphasis (tasks102/103)

Public and learner text uses one `.text-emphasis` class: the existing locally served Heebo body face at weight 600, inheriting color. Authored plain strings use paired `**` markers; React text consumers use `EmphasisText`. HTML emails and standalone confirmations use escaped text with inline `font-weight:600`. Attributes, subjects and text email parts use `plainEmphasisText`; never place markup in attributes. Legacy guillemets are supported at read time until data has been migrated. Payload Admin labels and controls are unchanged.

## Data migration

`deployment/migrate-guillemets-emphasis.ts` is an explicit data operation, not a schema migration or startup hook. Only `public.lessons.body` JSONB is eligible. The operator runner is:

```sh
EMAIL_SENDING_ENABLED=false GUILLEMETS_MODE=dry-run npm exec -- payload run deployment/run-guillemets-emphasis.ts
```

Run against the intended environment **inside its existing authorized connection boundary**. Do not expose production PostgreSQL or alter its IP allowlist. Production has not been inventoried from outside. Dry-run reads eligible documents, emits document IDs/counts and totals, and writes nothing through the migration. Review the inventory before applying. Unbalanced quotes abort apply before any update; resolve their intended formatting with the content owner rather than inventing text.

After the operator has authorization for that environment and has retained an approved pre-change database/row snapshot:

```sh
EMAIL_SENDING_ENABLED=false GUILLEMETS_MODE=apply GUILLEMETS_APPLY_CONFIRM=tasks-102 npm exec -- payload run deployment/run-guillemets-emphasis.ts
```

The confirmation is a guard, not authorization to act on production. This PR does not authorize or perform a deployment. Apply preserves words, IDs, course relationships, non-text nodes, metadata and existing format bits. It removes quote delimiters and ORs the Lexical bold bit. All writes are in one transaction, comparing original body and updated timestamp. A concurrent edit aborts and rolls back the transaction; rerun dry-run against the new content before another apply. Never disable retention/audit triggers. A second apply changes zero documents. Logs contain IDs/counts, never body text or credentials.

There are no deletes, schema changes, new tables or reverse migration. Automatic reversal cannot distinguish pre-existing bold from added bold. A later rollback requires the retained snapshot plus a comparison against current content, preserving intervening editorial edits.

## Verification

- `node scripts/check-guillemets.mjs` (also in PR CI): visitor source, templates, public assets, seeds/import content, and emails. The owned boundary is public site/learner routes, landing/course/content/public assets, selected email copy/rendering, and seed/import CMS copy. Admin, infrastructure, SQL, shell, workflows, tests/docs and syntactic internal comments are exempt. New content-owning directories must be added to the guard boundary.
- `node --test tests/guillemets-emphasis.test.mjs`: cross-node/link formatting, original metadata, nesting, malformed input, dry-run, idempotency, CAS rollback, source-scanner mutation fixtures, real course-body rendering and escaped inline email formatting.
- `tests/guillemets-local-fixture.ts`: fresh owned loopback database only, seeded public pages and synthetic course/lesson; proves actual PostgreSQL dry-run/apply/apply counts 1/1/0. Requires the explicit fixture database/port and emails off.
- `ops/qa/guillemets-server.mjs`: serve the isolated `.next-proof-t102` production build and its serialized configuration on loopback only. Requires `GUILLEMETS_LOCAL_SERVER=owned-loopback`, synthetic runtime configuration and emails off.
- `NODE_PATH=/srv/ops/qa/node_modules SITE_BASE_URL=http://127.0.0.1:8992 SITE_SHOTS=<absolute-output> node ops/qa/guillemets-emphasis.cjs`: signed-out, read-only browser case; 390x844 and 1280x900, light/dark, RTL, home/catalog/water/enroll, form removal, correct course link, no overflow/visible quote markers, computed 600 weight, viewport and full-page captures. No provider actions or form submissions.

Task103 changes only the approved public surfaces. The enrollment disclaimer lead is projected in its separate notice module; original lesson disclaimer text remains unchanged. Course/lesson terminology mapping is read-only and does not authorize blanket renaming.
