# Article media persistence (P0 L1)

Configured R2 continues to own article storage; course media and its protected
access rules are unchanged. Without R2, the standard Payload cloud storage plugin
stores article bytes in Postgres `article_media_bytes`. Filename and URL metadata
remain in `site_article_media`; the public `/admin/api/site-article-media/file/…`
contract and collection access checks are preserved. Run the additive
`20261218_120000_article_bytes` migration before serving a non-R2 deployment.
Local schema push registers the same table with Drizzle.

Upload/replacement/deletion adapter operations use the **same request transaction**
as Payload's document mutation and fail closed if that transaction is unavailable.
Replacing uploads clears `sourceHash` through the existing ownership hook. Byte
rows are private SQL storage, not a new REST collection. Existing size/MIME limits
continue to apply. Full responses carry `nosniff` and `no-cache`; byte ranges and
conditional GET optimization are not implemented for this small article adapter.

On an absent byte row, an authorized file read checks the legacy article disk
path first, then the bundled immutable source only if both `sourceKey` and the
SHA-256 `sourceHash` match. Null or mismatched hashes never restore seed art.
Backfill inserts only when current metadata still matches and never overwrites
stored bytes. Missing assets return 404. DB/filesystem errors other than ENOENT
remain errors rather than being misreported as missing files.

Before retiring a surviving legacy disk, operators may explicitly run
`npm run media:backfill-articles` in a non-R2 environment after migration. This
uses paginated metadata and the identical recovery path, reports counts only,
and does not change content or ownership. This task does not authorize running it
against staging or production. Already lost editor uploads cannot be reconstructed;
those require the editor's original file or a separate authorized backup restore.
Seed recovery can restore already lost, unchanged imported assets on their next read.

The shared `ArticleImage` client component owns compact 96×72 and 16:9 contain
hero error states. It uses existing paper/ink tokens and the existing decorative
water motif without new copy. A changed URL resets failed state for replacements.

Validation:

- `npm run test:unit`
- `ARTICLE_TEST_DATABASE_URL=<owned-loopback-db> npm run test:article-storage`
  requires an isolated Postgres database named `article_proof` on 127.0.0.1:55439;
  never point this fixture runner at existing application data.
- `npm run test:article-images` renders real React/CSS in a local browser fixture,
  blocks external requests and writes screenshots outside the repository. It uses
  Playwright from `/srv/ops/qa`; set `CHROMIUM_PATH` if required. The fixture verifies
  ready/error/recovered states at 390/1280, both themes, RTL and stable frame geometry.

Independent review, security approval, deployed five-route verification and PM
visual acceptance remain parent-owned gates; a local fixture is not deployed QA.

Published article images use the same staging origin as Payload uploads via
`stagingServerURL` in `staging/environment.ts`. With no `SERVER_URL`, Render
staging uses its validated `RENDER_EXTERNAL_HOSTNAME`; `NEXT_PUBLIC_SERVER_URL`
does not override that staging contract. Anonymous media access, image decoding,
and same-origin checks still run during the real deployment seed.
`tests/run-staging-startup-proof.sh` covers this path without URL overrides.
