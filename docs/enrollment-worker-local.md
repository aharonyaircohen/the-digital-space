# Standing local enrollment-worker check (tasks#101)

Use this when Render's free plan rejects one-off jobs. This exercises the real
`workEmails` and policy-checked capture provider against a **disposable restored
Staging database**. It is not approval to deliver email, deploy, change Render
settings, access Prod, or merge. Classify the check as automatic, risk:l2. Obtain
specific approval for workspace prep and disposable-resource cleanup first.
Serialize access to the fixed repository; preserve unpushed work and open PR files.

## Source and restore

1. Record the deployed commit. Prepare the approved branch using
   `/srv/ops/bin/codex-repo-prep.sh the-digital-space develop <approved-branch>`,
   then work in `/srv/codex/repos/the-digital-space`. Never install dependencies
   or copy a repository into a job directory. Use the existing Node 24.22.3
   toolchain and repository dependencies.
2. Prefer a fresh `pg_dump --format=custom --no-owner --no-acl` through an existing
   Staging access path. Use a private credential environment, `PGCONNECT_TIMEOUT=8`
   and `PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=60000'`.
   Never print credentials or put them on command arguments. Do not edit an
   allowlist to obtain access. If the bounded attempt fails, use the newest archive
   under `/srv/backups/staging-db`. Record the failure, source, archive creation
   date (`pg_restore --list`), size and SHA-256. A backup proof does not establish
   behavior against changes made after its creation.
3. Create a uniquely named disposable container with **no published ports**:

   ```sh
   docker run --detach --rm --name "$container" --network none \
     --env POSTGRES_HOST_AUTH_METHOD=trust \
     --env POSTGRES_DB=t101_worker_restored postgres:17-alpine
   ```

   Bound TCP readiness checks (`pg_isready -h 127.0.0.1 -U postgres`) to
   30 seconds; the temporary socket-only initialization server is not ready for
   restore. Restore with `pg_restore --no-owner
   --no-acl --exit-on-error` into `t101_worker_restored`. Mount a source archive
   read-only if using a helper container, also with `--network none`. Never restore
   over a service database. Preserve source archives.

   Render archives may contain stock-Postgres-incompatible column options:
   `ALTER TABLE ONLY ... ALTER COLUMN ... SET (pg_attver=...);`. If encountered,
   start another fresh disposable database and stream `pg_restore --file=-`
   through a filter removing **only those metadata lines**, then into
   `psql -X -v ON_ERROR_STOP=1`. Count excluded lines and verify every pipeline
   exit status (`set -o pipefail`). Never ignore other restore errors or filter
   data rows. Do not retain decoded SQL containing personal data in public evidence.
4. Obtain the container PID with `docker inspect --format '{{.State.Pid}}'`.
   Join only its network namespace using `nsenter -t "$pid" -n`; the host's
   repository and Node dependencies remain available. Record `ip -j link` and
   both `ip -4 -j route` / `ip -6 -j route`: only `lo`, no outbound routes.
5. Apply pending migrations from the **deployed commit**, not a newer application
   version. Compare relevant source first; stop on differences. For commit
   `0c2bff5c8a234a4c1b2ff71646a7abe4b7c69029`, the existing bounded native runner is:

   ```sh
   env -i PATH="$node_bin:/usr/sbin:/usr/bin:/bin" \
     APP_ENV=local NODE_ENV=production PAYLOAD_LOCAL_BENCHMARK=1 \
     PAYLOAD_MIGRATION_TEST=1 PAYLOAD_SECRET=t101-disposable-payload-secret-only \
     DATABASE_URL=postgres://postgres@127.0.0.1:5432/t101_worker_restored \
     EMAIL_SENDING_ENABLED=false \
     nsenter -t "$pid" -n timeout -k 5s 240s \
     node --import tsx staging/migrate-render.ts
   ```

   Record every pending migration and `migrations_committed`. Do not run deployment
   scripts or CMS seeding. Migrations can change restored CMS data; all such writes
   must stay in the disposable local copy.

## Two real worker runs

Create a fresh private evidence directory outside the repository. Set `evidence`
to its absolute path and `node_bin` to the approved Node toolchain's bin directory.
Choose a **local test cutoff** later than every restored enrollment and slightly
before the worker starts. This deliberately does not reuse the service activation
cutoff: a newer snapshot could already contain legitimate post-activation learners.
Do not change a service setting. The script refuses historical send rows; if a
future snapshot has history, stop and extend/review the proof to compare it without
clearing it. Never delete send history to make the check pass.

```sh
umask 077
mkdir -p "$evidence"
cutoff=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
# Run after this instant plus 1ms; the script verifies against the database clock.
env -i PATH="$node_bin:/usr/sbin:/usr/bin:/bin" \
  APP_ENV=local NODE_ENV=production \
  DATABASE_URL=postgres://postgres@127.0.0.1:5432/t101_worker_restored \
  EMAIL_TRANSPORT=capture EMAIL_PROVIDER=log EMAIL_SENDING_ENABLED=true \
  EMAIL_ALLOWED_TYPES=enrollment-confirmation EMAIL_ENROLLMENT_CUTOFF="$cutoff" \
  EMAIL_LINK_SECRET="$(openssl rand -hex 32)" \
  EMAIL_CAPTURE_DIR="$evidence/captures" \
  SERVER_URL=https://course-hub-private-preview.onrender.com \
  nsenter -t "$pid" -n timeout 30 node ops/qa/enrollment-worker-local.mjs
```

The random link secret is local and throwaway; never source `.env`, a Render env
snapshot, or real sender credentials. The closed environment rejects extra keys,
including Brevo credentials, test-recipient switches and recipient allowlists.
`EMAIL_SENDING_ENABLED=true` exists only in this isolated capture process.
The script fails before DB use unless network interfaces/routes are isolated and
an outbound socket fails with `ENETUNREACH`. A fetch rejection is an extra guard.
The Staging origin is used only to render link bytes; it is never fetched.

The script adds two synthetic `example.invalid` learners/enrollments to the
restored published `chronic-dehydration` course, at cutoff minus/plus 1ms. It
leaves every restored enrollment unchanged. With **no recipient allowlist**,
it calls `workEmails` twice and checks after **each** run:

- Exactly one capture and one sent row, one attempt, for the post-cutoff learner.
- Zero rows for the pre-cutoff learner and every restored enrollment; the second
  run leaves the full sent row unchanged.
- Captured subject, sender display name and text match the independent approved
  Markdown after only name/link substitution. HTML matches the approved renderer.

`proof.json`, `captured.html` and private `captures/*.json` contain the evidence.
The guard also fails on any unexpected recipient. This capture proof establishes
neither a Brevo sender address/configuration nor actual inbox/client rendering.
The approved sender display name is tested; no real sender credentials are loaded.
Do not rerun against the same DB/output directory: restore a new disposable copy.

## Browser evidence, review and finish

Render `captured.html` with the installed VPS Playwright Chromium, joining the same
network namespace. Use `page.setContent`, an offline context and an abort-all route;
never navigate to the portal link. At viewport widths 390 and 1280, check visible
text against captured text after whitespace normalization, `lang=he`, RTL document,
LTR portal link, zero horizontal overflow, link bounds within the viewport and
zero network requests. Save full-page screenshots as
`<job>/shots/captured-confirmation-{390,1280}.png` and the measured DOM evidence.
Do not describe this as inbox or live-site verification.

Run the confirmation/capture focused tests and
`node --test tests/enrollment-worker-local.test.mjs` with Node 24.22.3. Obtain a
fresh independent review of the exact commit, including isolation, privacy and
assertion coverage. Report writer/reviewer, source/date/hash, migrations, cutoff,
counts after both runs, screenshots and limitations. Keep dumps, real personal
data, captures and credentials out of Git. Run `/srv/ops/bin/fin-email-audit` on
delivery artifacts. Cleanup only the container/temp files this job created under
its explicit approval; keep evidence and original backups. Push/open the authorized
PR to develop referencing `aharonyaircohen/tasks#101`, wait at most 15 minutes for
CI, and do not merge. Write the task completion marker once, only at the end.
