# Permanent staging on Render

This document describes the permanent free staging environment for the-digital-space. It is the pre-production gate for changes that are already merged to `main`. It is not production and must never hold production or participant data.

## Purpose and scope

- Staging exists so a merged commit can run real migrations and receive QA before the same commit is deployed to production.
- Use synthetic data only. Do not import production database dumps, participant records, learner emails, payments, or private media.
- A temporary failure on staging must never block or alter the production service.

## Resources

| Resource | Name | Identifier |
| --- | --- | --- |
| Web service | `course-hub-private-preview` | `srv-dc3hk5gu01pc73emb7n0` |
| Database | `course-hub-private-preview-db` | `dpg-dc3hje8u01pc73em9lh0-a` |
| Public URL | — | <https://course-hub-private-preview.onrender.com> |
| Region | Frankfurt | — |
| Plan | Free web and free PostgreSQL 17 | — |
| Deploy branch | `main` | — |

The database expires on **25.12.2026 at 19:24 Asia/Jerusalem**. A reminder is scheduled for **18.12** to decide between a new free database and a paid database. Do not move staging to a paid database without Aharon's approval. A paid plan also requires an explicit billing decision; do not change billing as part of routine staging work.

Production remains the separate `tdspace` web service (`srv-dc5t55s9v7es73btkb3g`) at <https://tdspace.onrender.com> and <https://gameofcreation.tech>. See [the production Render guide](../production-render.md).

## Deploy source and release flow

- Staging deploys from `main`. Merging a PR to `main` auto-deploys the staging service `course-hub-private-preview` (`srv-dc3hk5gu01pc73emb7n0`, <https://course-hub-private-preview.onrender.com>). Staging autodeploy from `main` is on.
- Production web service `tdspace` (`srv-dc5t55s9v7es73btkb3g`, <https://tdspace.onrender.com> and <https://gameofcreation.tech>) stays autodeploy-off. Do not enable production autodeploy and do not change production Render settings.
- Production gets a manual deploy only, one production deploy at a time, of the exact commit (same SHA) that already passed staging migrations and staging QA. Use the Render deploy option `clearCache: do_not_clear`.
- Before promoting a SHA, check staging `GET /api/health/deep` with the staging `HEALTH_TOKEN`; see the gate below. HTTP 200 (`status: ok`) is expected when the database is up, all required migrations are applied, `emails` is not `unknown`/`stuck`, and r2 is not `unavailable`. Staging has no outbox cron, so `lastRun` may be `null` and overdue outbox rows are tolerated. Leftover ledger names are reported in `migrationExtras` and do not block.
- The `tdspace-outbox` cron also stays autodeploy-off. After the production web deploy, deploy the cron manually at the same `main` SHA. The Render cron API rejects deploy-by-commitId, so deploy latest `main` only after confirming `origin/main` equals the SHA being released; if `main` has moved past it, do not deploy the cron.
- After the outbox deploy, confirm the next run writes a fresh heartbeat and that production deep health returns HTTP 200 `status: ok`. Email sending stays off.
- Verify the live production site after every production deploy.
- The staging start command is already `bash staging/start-render.sh`. The build typechecks and then runs `next build --webpack`. The health check path is `/healthz`.
- Free Render has no pre-deploy command, so migrations stay inside the start script. The start script runs bounded forward migrations, then `staging/bootstrap.ts`, and only then opens the HTTP listener.
- The migration watchdog is 360 seconds so the first catch-up from the 25.11.2026 schema can finish. A failed or timed-out migration stops startup instead of serving an old schema.
- Operations sets `APP_ENV=staging`, `SERVER_URL=https://course-hub-private-preview.onrender.com`, `EMAIL_SENDING_ENABLED=false`, and `GROW_ENABLED=false` at deploy time. The existing `PAYLOAD_RENDER_STAGING=1` marker remains a legacy fallback; permanent staging is identified by `APP_ENV=staging`.

### Pull request and pre-production gate

1. A change goes through Codex CLEAN review and a green CI run on its pull request, before merge to `main`.
2. After merge to `main`, staging autodeploys automatically.
3. The staging start script applies migrations and then runs the synthetic bootstrap.
4. After the staging deploy is up, Kody runs the VPS Playwright post-deploy QA (KOD-46) over ssh against staging; see [VPS Playwright post-deploy QA (KOD-46)](#vps-playwright-post-deploy-qa-kod-46). This is the required routine post-deploy gate and replaces model-based Hermes post-deploy QA (KOD-43) for routine checks. Hermes may still be used for an occasional visual look, but it is not the required gate.
5. Before promotion, check staging `GET /api/health/deep` with the staging `HEALTH_TOKEN` in the HTTP header `Authorization: Bearer <token>`. The token lives only in `/home/box/secrets/portal-staging-health-token.txt` on the shared box (`chmod 600`). Never print the token, never put its value in the repository or this document, and never copy it into chat. HTTP 200 with `status: ok` is the expected terminal state when the database is up, required migrations are applied, `emails` is not `unknown`/`stuck`, and r2 is not `unavailable`. `lastRun: null`, a stale heartbeat, and overdue outbox rows do not block promotion because staging has no outbox cron. Extra ledger names appear in `migrationExtras` and are informational. A 503 still means a real failure (database, missing required migration, dead outbox rows, `emails` unknown/stuck, or r2 unavailable). The check also confirms unauthenticated requests are refused (401 when the token is set).
6. Only after staging migrations, staging QA, and the staging deep-health check pass may that same SHA be manually deployed to production, with `clearCache: do_not_clear`, one production deploy at a time.
7. After the production web service `tdspace` (`srv-dc5t55s9v7es73btkb3g`) is deployed at that exact SHA, manually deploy the `tdspace-outbox` cron at the same `main` SHA. The cron has autodeploy off. The Render cron API rejects deploy-by-commitId, so deploy latest `main` only after confirming `origin/main` equals the SHA being released. Do not deploy the cron if `main` has moved past the released SHA.
8. Confirm the next outbox run writes a fresh heartbeat, and that production `GET /api/health/deep` returns HTTP 200 with `status: ok`, authenticated with the production `HEALTH_TOKEN`. Do not document or print the production token value. Email sending stays off; do not set `EMAIL_SENDING_ENABLED` as part of this checklist.
9. Verify the live production site after the production deploy.
10. After production is up, Kody runs the same VPS Playwright post-deploy QA (KOD-46) over ssh against prod; see [VPS Playwright post-deploy QA (KOD-46)](#vps-playwright-post-deploy-qa-kod-46). This is the required routine gate after every production deploy. It does not replace the outbox same-SHA deploy or the heartbeat and production deep-health confirmation above.

### VPS Playwright post-deploy QA (KOD-46)

Kody runs this Playwright check over ssh as a deploy checklist step. Run it after the staging deploy is up and again after the production deploy is up, using the argument for the target environment:

```sh
ssh -o BatchMode=yes root@187.7.73.77 '/srv/ops/qa/post-deploy-qa staging'
ssh -o BatchMode=yes root@187.7.73.77 '/srv/ops/qa/post-deploy-qa prod'
```

Results are written to `/srv/ops/qa/runs/<timestamp>/` (screenshots, `qa-report.json`, `qa-log.txt`). Exit 0 means pass; a non-zero exit means fail and blocks sign-off.

Secrets for the runner live in `/srv/ops/secrets/portal-qa.env` on the VPS, owned by `root` with mode `0600`. Box copies of the same kinds of secrets stay under `/home/box/secrets/` (`portal-test-user.txt`, `portal-staging-test-user.txt`, `portal-staging-health-token.txt`, and the production `HEALTH_TOKEN` already documented above as not to be printed). Never print tokens or passwords, and never put values in this document.

The runner checks:

- Key pages load.
- Signed-out and test-user signed-in states.
- Mobile and desktop widths, and light and dark themes.
- No console or hydration errors.
- Footer text on `/courses/masa-banishima`.
- The exact safety notice and footer on `/courses/masa-banishima/consent` (GET only; no form submit).
- Network guard blocks `POST /api/progress-action` and other writes, except the test login `POST`.

Deep health is included in the script:

- Production: `/api/health/deep` must return HTTP 200 with `status: ok`, authenticated with the production `HEALTH_TOKEN`.
- Staging: `/api/health/deep` authenticates with the staging `HEALTH_TOKEN`; HTTP 200 with `status: ok` is success. `lastRun: null`, a stale heartbeat, and overdue outbox rows do not block staging because there is no outbox cron. A 503 still fails the gate: it means the database is down, a required migration is missing, an outbox row is dead, `emails` is unknown/stuck, or r2 is unavailable. Extra ledger names are listed in `migrationExtras` and do not by themselves make migrations unverified.
- Unauthenticated requests must be refused (401 when the token is set).

The in-script deep-health checks do not replace the staging deep-health gate in step 5 or the production heartbeat and deep-health confirmation in step 8. Hermes remains optional for an occasional visual look only.

## Work cadence policy

Standing policy from Aharon, 1.12.2026 07:29 Asia/Jerusalem, passed via Chief. It applies to all portal work.

- Work runs continuously, around the clock, including nights. There are no fixed hours.
- Do not use daily clock-based check triggers.
- When a task is done (live and verified), start the next task in the queue immediately.
- Target dates are completion deadlines, not start times. Examples: 3.12 for the course list / v3 #3, and 5.12 for R4.
- Long work and loops run on Codex on the VPS, so continuity does not depend on the PM agent being awake.
- Allowed routines:
  - Deadline reminders. Example: the staging database expiry reminder on 18.12.
  - Event-driven routines: CI, PR, and Codex completion.
- No routine starts work by the clock.
- Release gates are unchanged, see [Deploy source and release flow](#deploy-source-and-release-flow): opencode/Codex write, Codex reviews until CLEAN, CI is green, R2 backup before migrations, staging first and then production on the same SHA.
- All email sending stays off.

## Staging environment rules

### Emails must never go out from staging

- `EMAIL_SENDING_ENABLED` must be `false` or unset. Unset defaults to `false` in `emails/config.ts`.
- Capture (`EMAIL_TRANSPORT=capture` with an absolute `EMAIL_CAPTURE_DIR`) is an explicit staging/local decision only: it writes each rendered email as a synthetic JSON file (`0700` directory, `0600` files) on the server. Nothing leaves the server: no provider, no network call and no recipient/content logging. Never set it on production; config read and Node.js server boot refuse capture with `APP_ENV=production`, or with `NODE_ENV=production` unless `APP_ENV=local`/`staging` is explicit. Never put real learner data in captures. Disabled sending still sends nothing, and no Brevo credential is used or needed. See [Capture transport](../course-emails.md#capture-transport-localstaging-only).
- `EMAIL_TEST_SEND_ENABLED` must stay unset or `false`.
- Do not set `BREVO_API_KEY`, SMTP settings, or any other real email-provider credential on staging.
- Do not add outbox or backup crons to staging. Without a sender credential and with sending disabled, the app must not deliver mail.
- To confirm, inspect the environment variable names in the Render dashboard. Values are not needed and must not be copied into the repository or chat. Do not call endpoints or read logs in a way that prints secrets.

### No production payments

- `GROW_ENABLED` must be `false`.
- Do not add Grow production keys or smoove production credentials to staging.
- Never point a production Grow or smoove webhook at staging, and never point staging checkouts at the production payment flow.
- Landing-page preview may be exercised, but staging must not take real money.

### Media stays local and ephemeral

- Staging uses local disk through `PAYLOAD_MEDIA_DIR=/tmp/course-hub-staging-media`.
- Do not attach the production R2 bucket or copy production R2 credentials to staging.
- Free Render storage is ephemeral. Synthetic media may disappear on restart or spin-down and that is acceptable.

### Do not copy production secrets

Never copy these production values onto staging:

- `DATABASE_URL` (staging has its own separate free database)
- R2 production credentials (`R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`)
- `BREVO_API_KEY`
- `GOOGLE_CLIENT_SECRET`
- `EMAIL_LINK_SECRET`
- Any other production-only secret

Staging has its own `PAYLOAD_SECRET`, `STAGING_ADMIN_PASSWORD`, and `STAGING_VIEWER_PASSWORD`. Keep secret values in Render, not in the repository.

## Access and login

- Open `/login` for the learner password form. The form is shown because `APP_ENV` is `staging`.
- Synthetic learner: `demo-viewer@example.invalid`.
- Synthetic admin: `demo-admin@example.invalid`. Payload admin is at `/admin/login`.
- Passwords are never stored in the repository or in this document.
- The learner password lives only in `/home/box/secrets/portal-staging-test-user.txt` on the shared box, with `chmod 600`.
- The admin password is supplied to the bootstrap through `STAGING_ADMIN_PASSWORD` in Render. Ask operations or Aharon for access rather than writing the value anywhere.

The start script keeps the existing synthetic bootstrap. Do not replace it with a new seed script. Do not implement the production test-user PR (#129) as part of staging setup.

After #129 merges to `main`, a production-style test-login user may be added later. Until then, use the synthetic bootstrap learner above.

## Health and indexing

- `GET /healthz` returns `ok` on staging.
- `GET /api/health` returns HTTP 200 when the database answers, and 503 when it cannot.
- `GET /api/health/deep` is token-protected: send `Authorization: Bearer <staging HEALTH_TOKEN>`. Requests without valid credentials are refused (401 when the token is set). With the database up, all required migrations applied, `emails` healthy, and r2 not unavailable, it returns HTTP 200. Staging has no outbox cron, so `lastRun` may be `null` and overdue outbox rows are ignored; leftover ledger names such as `20261127_202207_add_course_space_brand_preset` may appear in `migrationExtras`.
- Free web services sleep after about 15 minutes idle and may take about a minute to wake. A cold start is not an outage.
- Staging must not be indexed. Staging responses send `X-Robots-Tag: noindex, nofollow`, and `/robots.txt` disallows all agents. Local development uses the same noindex behavior. Production keeps its current indexing policy; landing-page-level noindex files are unchanged.

## Safety

- Do not delete `tdspace-dev`, the `tdspace-preview` branch, Render services, or databases.
- Do not change billing, plans, or database capacity without Aharon's approval.
- Do not touch production Render, Grow, smoove, DNS, or production email defaults as part of staging work.
- Do not add Render Blueprint changes that would sync over production resources.
