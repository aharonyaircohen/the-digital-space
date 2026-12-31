## tasks#126: Masa readiness first slice, no sending activation

Documentation precedes implementation. This release adds fail-closed cohort email
readiness infrastructure and extra manual-conversion checks only. It does not
activate automatic Masa email or extend the #101 permitted-type list. All cohorts
start unapproved. No email/public copy is created; December 2026 templates remain
blocked. Existing chronic-dehydration confirmation copy and eligibility are retained.

Before any future live release, complete cohort recipient/template/send binding,
deployment-fixed cutoff, draft schedule generation from approved dates and copy,
pre-approval dry-run counts, Admin approval/revocation workflow, and candidate,
claim, retry and final-send gate coverage. Aharon must approve the exact live
behavior/version, recipients, readiness/date, copy, catch-up policy, monitoring
window and emergency stop, and any real test email. Deploy web and outbox together.
`EMAIL_SENDING_ENABLED` remains an emergency stop; no environment change, deploy,
real email or production access is authorized by this task. Conversion stays manual.
Any older instructions below describing live mail as enabled are historical and
must not be treated as evidence of current service settings.

Local proof must use the newest available staging backup in a disposable restore,
capture-only transport and blocked outbound networking. Reuse `.next-proof` for
any proof build. Record backup identity, existing CMS observations, tests, exact
reviewed commit, independent security verdict and CI in the job REPORT.md.

# develop → main release package — HOLD / DO NOT RELEASE

Prepared 16 December 2026 by Codex. This is a documentation package, not release authorization.
Snapshot: `develop` **e064abe08b7c477868f86979492cbf46d17d7cc4**;
`main` **3c5ba67de445d05bd372891af8a24e07f0fb18bd**.
All comparisons below use those immutable commits. Recompute the package if either release candidate changes.

**Aharon's single release approval is still required for main, production, the worker rollout,
production CMS writes, and production configuration. No approval has been given here.**
Merging to develop and deploying to staging are not publishing and need no extra approval
when independent review is CLEAN and the gate passes. Main and prod still stop for approval.
No merge to main, prod deployment/env edit, Brevo setting change or email send is part of this task.

## Blocking prerequisites before requesting release approval

- **Production preDeploy setting must be updated during the approved release.** The reviewed
  deploy runner is `npm run migrate:deploy`: forward migrations, then the shared insert-if-missing
  CMS seed. `render.production.yaml` declares this command. The live Render production web
  service still uses `npm run migrate`; this task does not change it. At release, set
  `serviceDetails.envSpecificDetails.preDeployCommand` from `npm run migrate` to
  **`npm run migrate:deploy`** and confirm the dashboard setting matches the Blueprint.
  Keep `startCommand` as `npm start`; never invoke staging bootstrap in production.
- **Current-staging rehearsal passed; older-schema rehearsal remains unverified.** kod-157c restored
  staging PG17 locally, ran the ledger-managed forward runner (36 already applied, zero pending),
  then CMS seed twice with no second-run table/sequence changes. This does not prove applying the
  five release migrations to a representative main/production-ledger snapshot. See evidence below.
- **Sending-off requirement is not currently satisfied in production.** A read-only configuration
  check found production sending would be enabled; staging sending is disabled. No setting was
  changed and no worker was run. Aharon must approve resolving production's existing state before
  any rollout. Keep sending disabled throughout an eventual approved rollout; enabling it is a
  separate decision. Do not change Brevo configuration or any frozen template.
- **Frozen Brevo campaign links are not verified.** GET of transactional templates returned zero;
  the campaign GET failed. This does not prove that already sent or frozen campaign links are safe.
  An authorized read-only export/audit of all frozen campaign links is required. Bare-origin links
  are ambiguous now that `/` is home; do not silently rewrite them or claim journey equivalence.
- Production migration ledger, backup/restore proof, future exact-SHA deploy/heartbeat and live
  smoke have not been verified by this task. These are execution gates, not completed checks.

### Release merge step — preserve ancestry (Chief, 16 December 2026)

Develop → main release PRs and hotfix back-merge PRs into develop must use a regular
merge commit: `gh pr merge <PR> --merge --match-head-commit <reviewed-head-sha>`.
Never use `--squash` for either path: it discards ancestry and can cause the same conflicts
on later releases. Feature PRs into develop may continue to use squash with
`--match-head-commit`. Require independent CLEAN review and passing checks on the exact head;
main and production still require explicit approval before execution.

**One-time prerequisite for the next release, documentation only:** first fetch current main
and develop and check `git merge-base --is-ancestor origin/main origin/develop`.
If main is not an ancestor (exit 1), merge main back into a branch from develop, resolve
conflicts, obtain independent CLEAN review and passing checks, and merge that PR into develop
with `gh pr merge <back-merge-PR> --merge --match-head-commit <reviewed-head-sha>`.
Then recheck that main is an ancestor before proceeding with the separately approved
release merge. If the check already passes, record that the prerequisite is satisfied;
do not create a duplicate back-merge. Stop on any other check error. No back-merge or
release is performed by this documentation change.

### Release gate: verify existing Staging CMS data (tasks#128)

Every change affecting CMS-sourced content must be verified against the **existing CMS data on
Staging before release**. Clean test fixtures alone are not sufficient. Record the affected content,
verification steps and results, with evidence, in the release report. If verification fails or
evidence is missing, stop: do not release.

### Production release gate: fresh verified backup before migrations (Chief, 29 December 2026)

Every production deploy whose release range contains a migration (any new file under `migrations/`,
or any data/seed change that runs in the pre-deploy step) must take a **fresh** database backup and
verify it **before** the deploy is triggered. The nightly 02:23 UTC archive does not count, whatever its age.

1. Confirm no production deploy is in progress, then trigger one manual run of the
   `tdspace-postgres-backup` Render cron (API or dashboard) and wait for it to succeed.
2. Verify in the private backup bucket (read-only listing) that a new archive exists under the
   production prefix, created after the trigger time and within the last 30 minutes, with a
   plausible size (not smaller than the previous nightly archive by more than 10%).
3. Verify the archive is readable: download it to the job's private sandbox and run
   `pg_restore --list` (must succeed and list the core tables and the migration ledger).
   When a disposable PostgreSQL 16 cluster is available, run `npm run backup:restore-check` instead.
   Delete the sandbox copy afterwards.
4. Record the archive key, creation time, size and the verification result in the release report
   and on the release issue. Only then trigger the single production deploy.
5. If any step fails, stop: do not deploy, and report the failure. Render point-in-time recovery
   is an extra layer, not a replacement for this gate.

Releases with no migration and no pre-deploy data change may rely on the latest nightly archive
(under 24 hours old), recorded in the report.

## 1. PR inventory (196–269)

GitHub PR merge SHAs were checked with `git merge-base --is-ancestor` against both snapshot refs.
There are **70 merged PRs in develop and absent from main by ancestry** in this range.
Grouping describes primary impact; several PRs span categories. Ops entries are included in the
code comparison, but merging application code does not authorize installing VPS tools or changing
backup, cleanup, cron, timers or QA installations on the VPS.

### Learner-facing

| PR | Change | Merge SHA |
| --- | --- | --- |
| [#196](https://github.com/aharonyaircohen/the-digital-space/pull/196) | Q3: editable learner display name on /account | `ce5636b30c29` |
| [#200](https://github.com/aharonyaircohen/the-digital-space/pull/200) | refactor: centralize content visibility decisions | `0668cde7d18c` |
| [#202](https://github.com/aharonyaircohen/the-digital-space/pull/202) | feat: allow enrolled learners to preview draft courses | `488bdba7e79e` |
| [#204](https://github.com/aharonyaircohen/the-digital-space/pull/204) | refactor: tokenize marketing hero colors with no visual changes | `f9ccf337d963` |
| [#205](https://github.com/aharonyaircohen/the-digital-space/pull/205) | refactor: tokenize evidence and results colors with no visual changes | `fb8c493db9c5` |
| [#206](https://github.com/aharonyaircohen/the-digital-space/pull/206) | refactor: tokenize practice and shared paper colors with no visual changes | `c0469fc9edf7` |
| [#207](https://github.com/aharonyaircohen/the-digital-space/pull/207) | refactor: tokenize journey and ribbon colors with no visual changes | `60024a358aaf` |
| [#208](https://github.com/aharonyaircohen/the-digital-space/pull/208) | refactor: tokenize guide and FAQ colors with no visual changes | `fb4a3ffb8da2` |
| [#209](https://github.com/aharonyaircohen/the-digital-space/pull/209) | refactor: tokenize details, share and footer colors with no visual changes | `eaa64a46eb57` |
| [#210](https://github.com/aharonyaircohen/the-digital-space/pull/210) | refactor: tokenize remaining marketing colors with no visual changes | `ae4b62a48727` |
| [#211](https://github.com/aharonyaircohen/the-digital-space/pull/211) | fix(qa): verify preview video with Origin and scoped progress | `50b4e8211aa3` |
| [#212](https://github.com/aharonyaircohen/the-digital-space/pull/212) | refactor: tokenize learner artwork colors with no visual changes | `635942620e9e` |
| [#213](https://github.com/aharonyaircohen/the-digital-space/pull/213) | refactor: tokenize learner control colors with no visual changes | `da82f3f40036` |
| [#214](https://github.com/aharonyaircohen/the-digital-space/pull/214) | refactor: centralize learner MUI color tokens with no visual changes | `115f6463d60b` |
| [#219](https://github.com/aharonyaircohen/the-digital-space/pull/219) | fix(learner): handle unavailable resume thumbnails | `3c86fa06c02b` |
| [#221](https://github.com/aharonyaircohen/the-digital-space/pull/221) | CHI-9: share unsubscribe and inline email color tokens | `c84bac5609eb` |
| [#228](https://github.com/aharonyaircohen/the-digital-space/pull/228) | style: tune shared dark shell with fixed light token roles | `fd36bc300351` |
| [#239](https://github.com/aharonyaircohen/the-digital-space/pull/239) | test(qa): cover theme toggle acceptance in staging runner | `914a9ba83157` |
| [#241](https://github.com/aharonyaircohen/the-digital-space/pull/241) | Back-merge open Google registration hotfix into develop | `f219037752cd` |
| [#248](https://github.com/aharonyaircohen/the-digital-space/pull/248) | test: cover S8 interest page gates and optional consent | `1c25a20be894` |
| [#250](https://github.com/aharonyaircohen/the-digital-space/pull/250) | fix: use course title for interest page metadata (KOD-143) | `67dddb999992` |
| [#257](https://github.com/aharonyaircohen/the-digital-space/pull/257) | feat(staging): hidden chronic dehydration course with lesson 1 only | `d92a6c12ca6d` |
| [#258](https://github.com/aharonyaircohen/the-digital-space/pull/258) | fix(staging): render lesson 1 using existing rich text | `5e0ae6125db2` |
| [#259](https://github.com/aharonyaircohen/the-digital-space/pull/259) | Fix lesson dark theme and enforce content theme QA gate | `e8d088ab9b2b` |
| [#261](https://github.com/aharonyaircohen/the-digital-space/pull/261) | fix: preserve selected video lesson contrast in dark mode | `e5324dd0f954` |
| [#263](https://github.com/aharonyaircohen/the-digital-space/pull/263) | Add portal home, site navigation and manual water system | `60fdf8f7790e` |
| [#264](https://github.com/aharonyaircohen/the-digital-space/pull/264) | feat(cms): versioned public site foundation | `6a55c6ab67d0` |
| [#265](https://github.com/aharonyaircohen/the-digital-space/pull/265) | Build CMS-managed home, water and catalog pages | `d5a85384390a` |
| [#267](https://github.com/aharonyaircohen/the-digital-space/pull/267) | Complete public Course catalog with independent display controls | `cfa14db62df4` |
| [#268](https://github.com/aharonyaircohen/the-digital-space/pull/268) | Make the manual system article editable with CMS draft and publish | `a56e8d5dbb97` |
| [#269](https://github.com/aharonyaircohen/the-digital-space/pull/269) | Move journey body into CMS verbatim | `e064abe08b7c` |

### Admin

| PR | Change | Merge SHA |
| --- | --- | --- |
| [#216](https://github.com/aharonyaircohen/the-digital-space/pull/216) | fix(admin): contain course overview at mobile widths | `66e3041b9d91` |
| [#220](https://github.com/aharonyaircohen/the-digital-space/pull/220) | CHI-9: migrate custom admin colors to scoped tokens | `8738c107206f` |
| [#229](https://github.com/aharonyaircohen/the-digital-space/pull/229) | style: define readable dark admin token roles | `3d911a6897e3` |
| [#231](https://github.com/aharonyaircohen/the-digital-space/pull/231) | Fix admin create and unauthorized-page target sizing | `fd7f428734b4` |
| [#251](https://github.com/aharonyaircohen/the-digital-space/pull/251) | Hold closing survey emails and explain missing-recording holds (r3) | `dda7538b0b8d` |
| [#254](https://github.com/aharonyaircohen/the-digital-space/pull/254) | Show held preview reason and gate eight admin warning captures | `aef70eb0b584` |

### Ops / QA

| PR | Change | Merge SHA |
| --- | --- | --- |
| [#197](https://github.com/aharonyaircohen/the-digital-space/pull/197) | test(qa): add CHI-9 light/dark visual baseline at 390 and 1280 | `01a6d5f83f2a` |
| [#198](https://github.com/aharonyaircohen/the-digital-space/pull/198) | fix(qa): mask name regions before persisting CHI-9 captures | `22a93ce8be5c` |
| [#199](https://github.com/aharonyaircohen/the-digital-space/pull/199) | test(qa): exclude host-gated previews from CHI-9 staging matrix | `c90d65cd8825` |
| [#201](https://github.com/aharonyaircohen/the-digital-space/pull/201) | fix(qa): wait for visual capture readiness | `ef98499fd139` |
| [#215](https://github.com/aharonyaircohen/the-digital-space/pull/215) | qa: add mandatory admin dashboard visual matrix cells | `d480604b9965` |
| [#217](https://github.com/aharonyaircohen/the-digital-space/pull/217) | fix(qa): stabilize capture raster across repaints | `9989a51968a9` |
| [#218](https://github.com/aharonyaircohen/the-digital-space/pull/218) | fix(qa): sanitize runtime logs and reports | `7dc59aeb3194` |
| [#222](https://github.com/aharonyaircohen/the-digital-space/pull/222) | fix(ops): preserve OpenCode patches across writer stops | `d53fb486c1b3` |
| [#223](https://github.com/aharonyaircohen/the-digital-space/pull/223) | fix(ops): provision verified ripgrep for the OpenCode sandbox | `6a0b89d22b8f` |
| [#224](https://github.com/aharonyaircohen/the-digital-space/pull/224) | fix(ops): share probed free-model writer profiles and safe installation | `0146332147ab` |
| [#225](https://github.com/aharonyaircohen/the-digital-space/pull/225) | test(ops): cover writer profile policy invariants | `d424bbcc7d44` |
| [#226](https://github.com/aharonyaircohen/the-digital-space/pull/226) | test(qa): verify existing saved resume cards and landings | `f8ffcb83c8bd` |
| [#227](https://github.com/aharonyaircohen/the-digital-space/pull/227) | fix(writer): pass Mac prompt text and exclude alpha models | `06d2a8018551` |
| [#230](https://github.com/aharonyaircohen/the-digital-space/pull/230) | Add writer fallback handoff for Box and Mac | `17796eedc73d` |
| [#232](https://github.com/aharonyaircohen/the-digital-space/pull/232) | Retry writer capacity failures and preserve guarded attempt patches | `f08a2b7ae8f9` |
| [#233](https://github.com/aharonyaircohen/the-digital-space/pull/233) | Isolate wrapper TMPDIR and clean owned scratch at job exit | `a35bc3b9effd` |
| [#234](https://github.com/aharonyaircohen/the-digital-space/pull/234) | ops(qa): gate staging CHI-9 visuals and axe after deployment | `3ef1b4483eb0` |
| [#235](https://github.com/aharonyaircohen/the-digital-space/pull/235) | fix(qa): verify dedicated learner identity and label axe observations | `543a6411dc9c` |
| [#236](https://github.com/aharonyaircohen/the-digital-space/pull/236) | fix(ops): safe automatic VPS backup disk hygiene (KOD-96) | `9aec68ea0a22` |
| [#237](https://github.com/aharonyaircohen/the-digital-space/pull/237) | QA: explicit learner-6 baseline capture and controlled policy rebind | `3d0166bb3915` |
| [#238](https://github.com/aharonyaircohen/the-digital-space/pull/238) | docs(qa): replace backup instructions with rollback records | `df2508ebcd15` |
| [#242](https://github.com/aharonyaircohen/the-digital-space/pull/242) | docs(qa): human E2E steps for the live Google test and test coupon (KOD-135) | `2851e534172b` |
| [#243](https://github.com/aharonyaircohen/the-digital-space/pull/243) | Fix disk-cleanup descriptor exhaustion during tree traversal | `761f26aef5d4` |
| [#244](https://github.com/aharonyaircohen/the-digital-space/pull/244) | test: cover staging Google registration in the QA gate | `00b62eb02493` |
| [#245](https://github.com/aharonyaircohen/the-digital-space/pull/245) | Tighten disk-cleanup branch and ignored-data policy with target counts | `72e2cfbe9f60` |
| [#246](https://github.com/aharonyaircohen/the-digital-space/pull/246) | Verify mocked staging registration via HTTP and welcome delivery in CI | `b848d497f073` |
| [#252](https://github.com/aharonyaircohen/the-digital-space/pull/252) | Allow configured test domains in the final email audit | `1298bd169f39` |
| [#253](https://github.com/aharonyaircohen/the-digital-space/pull/253) | fix(fin-email-audit): ignore numeric package versions and bare noreply suffixes | `0c0172a0dfef` |
| [#255](https://github.com/aharonyaircohen/the-digital-space/pull/255) | fix(ops): reliable Codex task wrappers and private temp regressions | `ca0d3fd891b3` |
| [#256](https://github.com/aharonyaircohen/the-digital-space/pull/256) | fix(backup): fast preflight and actual invocation outcomes | `1fa86a73e42b` |
| [#260](https://github.com/aharonyaircohen/the-digital-space/pull/260) | fix(qa): preserve avatar appearance in theme evidence | `4f7ce81783b7` |
| [#262](https://github.com/aharonyaircohen/the-digital-space/pull/262) | fix(ops): keep reporting channel alive during backup quiescence | `316a729735c6` |
| [#266](https://github.com/aharonyaircohen/the-digital-space/pull/266) | Fix CMS menu selectors in staging browser gate | `c1d84f58c3b7` |

Excluded explicitly: #240 is on main, with its back-merge represented by #241 below;
#249 was closed unmerged; #203 and #247 are not PRs (PR API returned 404).
No other number in 196–269 is omitted.

## 2. Backup first, then forward migrations

**Future approved production procedure only — none of these commands was run on production.**
Use an operator shell with secrets injected securely, shell tracing disabled, PostgreSQL 16 tools
matching the production server, and no credentials in arguments, terminal output or artifacts.
Bound every command by the release wrapper; cap Node with `NODE_OPTIONS=--max-old-space-size=1536`;
run one build/deploy at a time. Never start a backup job that prunes existing backups as part of this
package: `npm run backup:create` invokes retention and is not the non-pruning backup below.

Before migration, record the old web and outbox SHAs, current migration names/batches and protected
record counts/hashes privately. Confirm sending is disabled on web and worker. Obtain an approved
write-quiescence window so a database restore has an agreed recovery point; do not modify cron or
stop any protected service without that explicit approval.

1. Create a new restricted backup directory, e.g.
   `/root/tdspace-release-backups/<approved-release-sha>/` (0700), outside the ephemeral task cleanup.
   In an approved production shell, supply libpq's `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`,
   `PGPASSWORD`, `PGSSLMODE` via a protected credential mechanism; never echo them. Run:

   ```sh
   umask 077
   timeout 300 pg_dump --format=custom --no-owner --no-acl \
     --file=/root/tdspace-release-backups/<approved-release-sha>/database.dump
   timeout 60 pg_restore --list \
     /root/tdspace-release-backups/<approved-release-sha>/database.dump \
     > /root/tdspace-release-backups/<approved-release-sha>/database.toc
   sha256sum /root/tdspace-release-backups/<approved-release-sha>/database.dump \
     > /root/tdspace-release-backups/<approved-release-sha>/database.dump.sha256
   ```

   Require pg_dump exit 0, nonempty dump/TOC and a matching checksum. The checksum and TOC alone
   do not prove recoverability. Retain the dump through acceptance/rollback windows; copy it to an
   **approved private off-host backup destination** and verify its checksum there before proceeding.
   The off-host destination/retention owner must be identified at approval; none was selected here.
2. Restore the dump into an owned, isolated PostgreSQL 16 database with
   `pg_restore --exit-on-error --no-owner --no-acl --dbname=<isolated-db> <dump>` using local-only
   credentials. Compare migration ledger and users/courses/enrollments counts to the snapshot,
   check constraints, and verify CMS and protected-record invariants. No live DB is a restore target.
   Record the dump checksum, restored counts, target identity, exit statuses and verification time.
   Fail the gate on any mismatch. Cleanup only the rehearsal's own inode-verified files/database.
3. Query the actual production `payload_migrations` read-only. Require no dev-push batch `-1`,
   and no unknown/drifted migrations. Determine pending entries by ledger membership in
   `migrations/index.ts` order; never replay an applied migration or infer the DB ledger from Git.
4. From the approved release SHA, set the Render web preDeploy command to `npm run migrate:deploy`
   as specified above. That command bounds forward migration at 360 seconds and the subsequent
   seed at 120 seconds (each with a 5-second kill grace). Coordinate one deploy runner; do not
   also run shell migrations or a concurrent seed. Compare the resulting ledger to the complete
   committed list before opening public new-page traffic. Any migration or seed failure stops the rollout.

The five migration entries added since main, in their actual registry order, are:

| Order | Migration | Effect |
| --- | --- | --- |
| 1 | `20261208_160000_preview_drafts_permission` | Default-false learner preview permission and survey preview provenance; replaces survey-lock function. |
| 2 | `20261215_190000_site_foundation` | Versioned site pages, menus and systems, enums and document relationships. |
| 3 | `20261215_200000_course_catalog` | Independent Course catalog metadata, including version fields. |
| 4 | `20261215_210000_system_article` | CMS system article body and version body. |
| 5 | `20261215_220000_journey_copy` | Versioned journey copy collection, enums and document relationships. |

If production is behind main, its older pending entries must run first. The full authoritative order
is `migrations/index.ts`; do not execute only these five against an unknown production ledger.
Migrations are ledger-managed forward steps, not generally SQL-idempotent standalone scripts.

### Staging dump dry-run evidence

**kod-157c follow-up, 16 December 2026: PASS for the current staging snapshot.** Source code:
`3b5638474df7956771cc1ddccba8edd181907e15`. Under Chief's exact temporary-access approval,
the staging DB allowlist was verified empty, only `187.7.73.77/32` was added through Render's API,
and an exit trap was registered before any access change. The entry was removed immediately after
the read-only dump; a fresh API GET verified an empty list again. No production DB/config was changed.

The cached PG17 image first failed restore on `pg_attver`; a fresh `postgres:17.12-alpine` client/server
then restored the unchanged custom-format snapshot successfully. Earlier Docker bridge DNS failures
were resolved with host networking for the dump client. Every failed attempt also removed/verified
the allowlist and cleaned its owned artifacts. No source dump contents were printed or copied out of
`/root/kod-157c`. Successful dump SHA-256:
`fb82a7bd95be3a9d0523c24cd33d33c22cb8650042f264f03186252573c63501`.

The forward migration runner checked the actual ledger against registry order: **36 applied,
zero pending**, no unknown names or dev-push batch. Thus it passed as a no-op; it did not replay the
five release migrations against an older schema. Schema push and all Payload onInit hooks were
disabled, and the CMS seed ran only in explicit owned-loopback local mode with sending/integrations
disabled. Both sequential seed calls passed. First seed changed no tables in this already seeded
snapshot; the second left **all 48 table hashes and all sequence values unchanged**. Existing users,
non-catalog courses, enrollments, lessons/progress, surveys, coupons, email sends and domain events
retained their hashes. Required published home/water/catalog, menus, manual article and journey
records were present. This does not test creating missing CMS content from production's older state.

The dump, private libpq file and both temporary containers/database were deleted after device/inode
or full container-ID/ownership verification. Logs: `/root/kod-157c/dryrun.log`; final allowlist read:
`/root/kod-157c/allowlist-final.json`. Real staging data, main, prod sending and Brevo were untouched.
Production sending's previously observed live state remains on; it was not disabled by this task.
The production seed runner is now implemented as described in section 4; live production execution remains unverified.
A representative older-ledger restore/migrate/create-seed rehearsal remains required before release.

## 3. Production variables and services (names only)

There are **no newly introduced names** in `.env.example` or `render.production.yaml` relative to
main. Read-only web env-name comparison also found no new production-required application names;
only staging/test names differ. This is not proof of correct values, worker parity or external service
readiness. Do not copy staging flags, capture transport, synthetic credentials or media paths into prod.

Review existing names on the service that reads them, without copying values into this doc:

| Service | Names / requirement |
| --- | --- |
| `tdspace` web | `NODE_VERSION`, `NODE_ENV`, `NEXT_TELEMETRY_DISABLED`, `APP_ENV`, `DATABASE_URL`, `PAYLOAD_SECRET`, `SERVER_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `WEBHOOK_SECRET`, `HEALTH_TOKEN`, `BREVO_WEBHOOK_TOKEN`, `SENTRY_DSN`; plus shared config below. |
| `tdspace-outbox` | Existing cron worker, not a newly invented service. `NODE_VERSION`, `NODE_ENV`, `APP_ENV`, `DATABASE_URL`, `SERVER_URL`, `WEBHOOK_SECRET`, `SENTRY_DSN`; plus shared config below. Deploy manually to the same approved main SHA **after** web migration success. #251 changes `emails/worker.ts`; deploying only the web does not roll out those holds to the worker. **This rollout still needs Aharon's approval.** |
| Shared web + worker | `GROW_ENABLED`, `GROW_API_BASE`, `GROW_PAGE_CODE`, `GROW_USER_ID`, `EMAIL_SENDING_ENABLED`, `EMAIL_PROVIDER`, `EMAIL_LINK_SECRET`, `EMAIL_ALLOWLIST`, `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO`, `BREVO_API_KEY`, `BREVO_SYNC_ENABLED`, `BREVO_EVENT_LISTS`. Preserve approved Grow behavior; do not enable sending or Brevo sync as part of code rollout. |
| `tdspace-db` | Existing production PostgreSQL service, version 16. No service creation or IP allowlist edit is authorized here. |
| `tdspace-postgres-backup` | Existing backup cron; `APP_ENV`, `DATABASE_URL`, `SENTRY_DSN`, `BACKUP_R2_ACCOUNT_ID`, `BACKUP_R2_BUCKET`, `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY`, `BACKUP_R2_PREFIX`. Do not change its job, schedule, timer, service or retention settings. |

Dashboard-managed configuration remains `sync: false` in the Blueprint. Do not sync a staging
Blueprint into the production workspace. Both production web and worker were observed as manually
deployed from main with autodeploy off; that observation is not permission to deploy either.
After an approved worker rollout, require a fresh heartbeat and authenticated `/api/health/deep` 200,
with the intended sending-disabled state; no manual worker run in this task.

### tdspace-outbox: inspect backlog, controlled rollout and kill switch

**Future approval procedure only.** Production web/outbox sending is currently on; preserve that
live state during this task. No worker run, send, configuration change or Brevo change is authorized
here. Before a future worker deployment/enablement, Aharon must approve the exact SHA, recipient
scope, backlog disposition, observation window and emergency stop. The existing cron runs every
five minutes; a web deploy alone does not update it.

There are two independent paths in `integrations/run-worker.ts`: `workOutbox` handles
`domain_events` (Brevo contact/event sync and Grow payment approvals), then `workEmails` computes
course-email candidates from templates/enrollments and tracks attempts in `email_sends`.
An empty `domain_events` queue does not mean no learner emails are due. Never run
`npm run outbox:work` just to inspect the queue: it processes integrations and writes a heartbeat.

With approved read-only DB access and injected libpq credentials, run the following in a bounded
`psql -X -v ON_ERROR_STOP=1` session. It emits aggregate counts/types/ages only; do not select
payloads, recipients, message content, provider IDs or idempotency keys into shared evidence.
Keep the transaction open only for these queries:

```sql
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';
-- Unprocessed integrations, future retries and dead events requiring review.
SELECT type, status,
       CASE WHEN created_at < now() - interval '24 hours' THEN 'over_24h'
            WHEN created_at < now() - interval '1 hour' THEN '1h_to_24h'
            ELSE 'under_1h' END AS age,
       count(*) AS queued,
       count(*) FILTER (WHERE status IN ('pending','failed')
                         AND next_attempt_at <= now()) AS runnable_now,
       max(now() - created_at) AS oldest
FROM domain_events WHERE processed_at IS NULL OR status = 'dead'
GROUP BY type, status, age ORDER BY type, status, age;

-- Persisted delivery attempts, including uncertain or exhausted deliveries.
SELECT t.key AS template_type, s.status, count(*) AS attempts,
       max(now() - s.created_at) AS oldest,
       count(*) FILTER (WHERE s.delivery_uncertain) AS uncertain
FROM email_sends s JOIN course_emails t ON t.id = s.course_email_id
GROUP BY t.key, s.status ORDER BY t.key, s.status;

-- Conservative backlog: includes never-attempted enrollment/template pairs.
-- An upper bound, not an exact due/send count: includes future/closed windows,
-- suppressed/held emails, retry delays and recipients outside EMAIL_ALLOWLIST.
SELECT t.key AS template_type, t.trigger, count(*) AS candidate_upper_bound,
       max(now() - e.created_at) AS oldest_enrollment,
       count(*) FILTER (WHERE s.id IS NULL) AS never_attempted
FROM course_emails t JOIN courses c ON c.id = t.course_id
JOIN enrollments e ON e.course_id = c.id
JOIN users u ON u.id = e.user_id
LEFT JOIN email_sends s ON s.course_email_id = t.id AND s.user_id = e.user_id
WHERE t.status = 'approved' AND c.state = 'published'
  AND e.revoked_at IS NULL AND e.emails_unsubscribed_at IS NULL
  AND u.role = 'learner' AND NOT u.disabled
  AND (s.id IS NULL OR (s.status = 'failed' AND s.attempts < 3))
GROUP BY t.key, t.trigger ORDER BY t.key, t.trigger;

-- Each count should be zero. Do not expose the grouped keys/identities.
SELECT 'event_idempotency' AS check_name, count(*) AS duplicate_groups
FROM (SELECT idempotency_key FROM domain_events
      GROUP BY idempotency_key HAVING count(*) > 1) d
UNION ALL
SELECT 'email_template_user', count(*)
FROM (SELECT course_email_id, user_id FROM email_sends
      GROUP BY course_email_id, user_id HAVING count(*) > 1) d
UNION ALL
SELECT 'email_idempotency', count(*)
FROM (SELECT idempotency_key FROM email_sends
      GROUP BY idempotency_key HAVING count(*) > 1) d;

-- Logical duplicates can exist despite distinct unique keys: review before rollout.
SELECT 'same_event_payload' AS check_name, count(*) AS review_groups
FROM (SELECT type, user_id, course_id, payload::text FROM domain_events
      WHERE processed_at IS NULL OR status = 'dead'
      GROUP BY type, user_id, course_id, payload::text HAVING count(*) > 1) d
UNION ALL
SELECT 'same_template_address', count(*)
FROM (SELECT s.course_email_id, normalize_email_address(u.email)
      FROM email_sends s JOIN users u ON u.id = s.user_id
      GROUP BY s.course_email_id, normalize_email_address(u.email)
      HAVING count(DISTINCT s.user_id) > 1) d;
ROLLBACK;
```

Verify the existing unique constraints/indexes on `domain_events.idempotency_key` and
`email_sends(course_email_id,user_id)`. `email_sends.idempotency_key` has a non-null generated UUID
default but no unique constraint; its duplicate query is an anomaly check, not an enforced guarantee.
Investigate any duplicate or uncertain group before enabling. The SQL is inventory, not delivery authorization or proof of
provider non-delivery. Aharon decides which dated items may drain and which should be marked stale
or held, with exact IDs retained privately and a reviewed mutation plan. There is no generic stale
status shared by these tables. Do not delete/requeue a backlog, bulk-retry skipped integrations or
release `unknown`/uncertain sends as cleanup. Confirm prior delivery with the owner before any resend;
provider deduplication is time-limited (30 minutes; code uses a 25-minute unconfirmed retry window).
Enrollment-trigger templates without `not_before`/`send_until` can catch up old enrollments indefinitely.

The course-email path supports `EMAIL_PROVIDER=log` with `EMAIL_SENDING_ENABLED=true`: it computes
and renders candidates without contacting the provider or recording delivery attempts. It still
requires the normal valid URL/link-secret configuration. It is **not a dry-run flag for the whole
worker**: integrations run first and the heartbeat is written. Use an independently reviewed,
isolated course-email-only rehearsal against a restored snapshot; do not run the full CLI against
prod as a preview. `EMAIL_ALLOWLIST` can restrict course recipients for a future approved limited
live observation, but does not restrict integrations. Fixed caps are 200 course candidates and 10
integration events per invocation, not a configurable one-email canary. Dry course candidates do not
decrement the live-send budget, so a log run can report more than 200 across templates. No whole-job
dry-run or configurable single-send mode exists. Capture transport is staging/local only.

After an approved backlog decision and matching web/worker SHA, start with that isolated dry proof,
then a separately approved recipient allowlist/window if live observation is authorized. Watch the
first cron invocation: template-level `course_emails_run` counts, `email_job_heartbeats` freshness/status,
new `email_sends` statuses, uncertain/stuck rows and owner-confirmed provider delivery/duplicate results.
Stop on unexpected old recipients, duplicate/uncertain sends, elevated failures or a stale heartbeat;
inspect counts again before widening. Never write recipient addresses or tokens to shared logs.

**Fast kill switch (requires production approval):** set `EMAIL_SENDING_ENABLED=false` on
`tdspace-outbox` and restart/redeploy so the next process reads it; course sends stop on subsequent
runs. Admin test sends are independently gated by
`EMAIL_TEST_SEND_ENABLED=false` on `tdspace`; include that flag only if the approved incident scope
requires stopping admin test sends too. These flags do not stop `workOutbox` integration deliveries. For a full worker stop,
suspend the Render cron service `tdspace-outbox` and cancel any active run under the approved incident
plan; confirm no next scheduled invocation starts. Pausing future schedules alone does not cancel an
active run. Already accepted provider requests cannot be recalled, and interrupted `sending` rows
may require uncertain-delivery reconciliation. Do not change Brevo configuration or the protected
backup cron. No kill switch or service stop was executed by this task.

## 4. Initial CMS content — must precede public cutover

Single source: `site/seed.ts:seedSite`, which calls `site/journey.ts:seedJourney` first.
The shared command is **`npm run migrate:deploy`**, implemented in
`deployment/migrate-deploy.sh`. On production it runs bounded `npm run migrate`; on staging it
retains the bounded diagnostic forward migration runner. Both then run the same bounded
`deployment/seed-site.ts` entrypoint. `staging/start-render.sh` calls this npm command before
its staging-only synthetic bootstrap and listener. Production keeps `npm start` and never runs
synthetic bootstrap.

The shared seed runner requires Render, `NODE_ENV=production`, an explicit staging/production
application environment, and non-destructive mode. It calls `seedSite(payload, 'deploy')` with
schema push disabled by the deployed environment and `disableOnInit: true`, suppresses DB/content
logs, closes Payload and its pool, and logs `[site-seed] insert-if-missing complete` on success.
Default seed calls and local-proof authorization still reject production. The legacy
`staging/seed-site.ts` entrypoint remains staging-only. For an owned-loopback rehearsal, initialize
Payload with schema push disabled and `disableOnInit: true`, then call `seedSite(payload, true)`.
Never point a local-proof config at a remote DB.

**Release action, not performed here:** change the Render production web service's nested
`serviceDetails.envSpecificDetails.preDeployCommand` from `npm run migrate` to
**`npm run migrate:deploy`**, matching `render.production.yaml`. Keep its start command
`npm start`. Main merge, production setting changes, production deploy and production CMS writes
still require release approval. A representative older-ledger restore/migrate/create-seed rehearsal
remains required; staging proof does not establish production runtime behavior.
Do not run `pilot:seed`, email seed, survey seed, or hidden-course fixtures to populate public pages.

| Destination / object | Source and creation | Repeat behavior |
| --- | --- | --- |
| `/courses/masa-banishima` journey | `seedJourney` creates published `site-journeys` slug `masa-banishima`; copy from `content/journey-copy.json` plus the existing price label. | Idempotent by slug; preserves an existing journey, including drafts/editor changes. |
| `/` | `homeSeed`, published `site-pages` path `/`. | Create if absent; leaves every existing published/draft record untouched, including missing CTA fields. |
| `/water` | `waterSeed`, published `site-pages` path `/water`. | Create if absent; preserves existing record/editor work. |
| `/courses` | `catalogSeed`, published `site-pages` path `/courses`; catalog metadata on draft Course slugs `site-catalog-masa` and `site-catalog-water`. | Create if absent by path/slug; independent `catalog.display` markets these offerings without publishing lessons. |
| Navigation/footer | `menuSeeds`, published `site-menus` keys `primary`, `footer`. | Create if absent; preserves every existing menu, including missing links and pending drafts. |
| `/systems/manual-ro-vortex` | `systemSeeds`, published `site-systems` slug `manual-ro-vortex`; `content/manual-ro-vortex.json`. | Create if absent; preserves every existing record, including an empty article or pending draft. |

**Idempotent: yes for a completed sequential run**, strictly insert-if-missing by path/slug/key.
Existing content is never updated, backfilled or republished, including drafts and empty legacy fields.
Do not run seeds concurrently. No assumption that existing drafts are published or malformed/empty documents
are repaired: inspect published content explicitly and stop if any required page is empty/404.
Run the seed twice in isolation, compare all affected records/version counts and protected-data hashes,
and verify the second run writes nothing. Existing course/user/enrollment rows must remain unchanged.
**Course 4 remains a hidden draft; never publish it, enroll anyone, change its lessons or expose
`/learn/4` links.** The CMS seed creates no lessons and changes no existing course rows.
This package neither seeds nor publishes course 4 in prod.

Production readiness requires a reviewed production runner and approved content plan resolving the
production guard. After it runs, verify nonempty published home, catalog (both complete marketing
entries), water, journey copy, menus and manual; render each page at 390 and 1280, both themes, with
no serious/critical axe findings or overflow. A seed's exit status alone is insufficient.

## 5. Hotfix #240 back-merge — already present

Main hotfix [#240](https://github.com/aharonyaircohen/the-digital-space/pull/240),
`3c5ba67de445d05bd372891af8a24e07f0fb18bd`, was back-merged as its own small develop PR
[#241](https://github.com/aharonyaircohen/the-digital-space/pull/241),
`f219037752cd3533f4a9fadca6b7a913c466f4eb`, merged 12 December at 21:28:28 UTC.
The #240 SHA is not an ancestor of develop because the back-merge was squashed; #241 is an
ancestor. No duplicate back-merge PR is needed. Historical independent review is not re-attested
by this document; this task rechecks the actual diff and current tests.

Exact current snapshot diff for all 12 paths touched by #240 (`git diff main develop -- <path>`):

| Path | Current status |
| --- | --- |
| `app/(landing)/courses/masa-banishima/consent/page.tsx` | Byte-identical. |
| `auth/google-handlers.ts` | Byte-identical, including registration destination/routing. |
| `auth/learner-identity.ts` | Byte-identical, including guarded new identity creation. |
| `docs/runbooks/registration-switch.md` | Byte-identical. |
| `tests/google-flow.test.mjs` | Byte-identical. |
| `auth/google-config.ts` | Diff +14/−7: adds guarded staging QA client fallback; retains consent return allowlist. |
| `auth/google-store.ts` | Diff +12/−6: shared visibility SQL, published-only `systemViewer` routing, name projection and explicit imports; retains locked identity creation and transactional binding. |
| `tests/google-db-proof.mjs` | Diff +13/−0: adds visibility/preview DB proofs. |
| `tests/google-registration-db.ts` | Diff +122/−0: captured welcome, preview/published routing and QA identity proofs. |
| `tests/google-registration.test.mjs` | Diff +140/−0: staging QA seam and routing regressions. |
| `tests/qa_google_registration_runner.mjs` | Diff +12/−46: delegates to shared HTTP registration lifecycle. |
| `tests/registration-switch.test.mjs` | Diff +8/−6: tests request-time CMS journey body. |

At #241 itself, eight of the twelve files were byte-identical to #240; the four differences were
`auth/google-store.ts` and the three DB/registration test files, accommodating develop's existing
visibility work. Current seven differing files above are expected develop changes, not a missing
hotfix. Verify both login-first and course-first entry, registration-open/closed behavior, identity
reuse and published-only routing on an isolated fixture; no real registration, coupon or OAuth
submission is authorized against staging/production by this package.

## 6. Smoke checklist — read-only remote checks

This is the release smoke list, not a claim that the full list ran in this task. Use GET/HEAD and
read-only browser navigation on remote environments. Do not submit forms, login/OAuth attempts,
progress, surveys, coupons, unsubscribe POST, test sends or email-copy actions. Inspect forms and
URLs without submitting. Run mutation proofs only on owned synthetic loopback fixtures.

### Eight old routes (preserve known status, redirect, content and links)

1. `/courses/masa-banishima`
2. `/courses/masa-banishima/consent`
3. `/courses/masa-banishima/screening`
4. `/courses/masa-banishima/screening/stop`
5. `/courses/masa-banishima/welcome`
6. `/login`
7. `/courses/dmama-haya`
8. `/learn`

Compare logged-out destinations/statuses to the approved eight-route baseline. Auth-gated routes
may redirect; 200 for every route is not the criterion. Use existing sessions for authorized read
checks, with masked evidence. Preserve query parameters and intended return destinations.

### New/changed public routes and newly added endpoints

| Route | Required check |
| --- | --- |
| `/` | Nonempty published home, catalog/journey/water/system links, menus/footer, signup labels; GET only. |
| `/courses` | Nonempty published catalog heading and two complete marketing offerings; course 4 absent. Implemented by the CMS catch-all, not a static page file. |
| `/water` | Nonempty published content and `#water-updates` anchor; no live submission. |
| `/systems` | Published listing and correct manual destination. |
| `/systems/manual-ro-vortex` | Nonempty complete manual, headings/anchors, original content and download/link targets. |
| `/[...sitePath]` | Every published CMS path resolves, drafts/nonexistent paths return 404; reserved auth/API/admin/learner paths remain owned by explicit routes. Enumerate actual published paths after the approved seed. |
| `/site/updates` | New POST handler: GET must reject the method; inspect form action/consent/error UI. Validate POST/rate-limit evidence only in isolation. |
| `/account/name` | New POST handler: GET must reject the method; existing-session account name read/prefill, authorization/CSRF checks in isolation. |
| `/account`, `/learn/<courseId>`, `/learn/<courseId>/<lessonId>`, `/learn/<courseId>/survey` | Existing authenticated routes changed by this package: name, resume, theme and preview/ACL checks with approved read-only fixtures. No `/learn/4` links. |
| `/sitemap.xml`, `/robots.txt` | Published URLs/canonicals, production indexing versus staging noindex, no draft/hidden-course leaks. |
| `/admin`, `/admin/students`, `/admin/email-preview` and site collections | Existing-session read-only rendering at 390/1280; no publish/save/send actions. Held-email warnings and closing-survey holds visible. |
| `/api/health`, `/api/health/deep` | Health and authenticated deep health; redact token, require database/migrations/heartbeat healthy. |

The six added route files since main are the water/systems/manual pages, CMS catch-all,
`/site/updates` and `/account/name`; `/` is changed in place. `/courses` is a new seeded CMS path.
Keep host-gated synthetic previews inaccessible in prod.

### Every course-email link, including frozen Brevo links

Use the existing **GET** `/admin/api/email-course-preview` / `/admin/email-preview` with an existing
admin session, every course/template (including drafts and held entries), and the approved production
origin. This renderer has no provider/write path. Extract every href from HTML and every URL from
plain text/body/CTA; compare to the actual stored CMS templates, not only the checked-in seed.
Persist only template keys and sanitized URL targets/statuses, never recipients, signed tokens or
raw message bodies. The complete live CMS template inventory remains not verified here.

| Checked-in source link coverage | Destination / check |
| --- | --- |
| `welcome` CTA; `day-1` through `day-7` CTAs | `{{courseUrl}}` → `/learn/<courseId>`; login return path preserved, correct course, enrollment ACL enforced. |
| `opening-survey`, `closing-survey` CTAs | `{{courseUrl}}/survey`; correct learner/course/stage, no submission; closing template remains held as required by #251. |
| `reminder-1` through `reminder-7` | No CTA in checked-in seed; still inspect rendered footer and any CMS edits. |
| Welcome body WhatsApp URL | Exact frozen `introWhatsAppUrl` in `landing/site.ts`; confirm target matches without joining or messaging. Zoom is provided in the group, not a generated email URL. |
| Every template footer; Brevo List-Unsubscribe headers | `/emails/unsubscribe?u=<masked>&c=<courseId>&t=<masked>`; GET confirms only, POST changes state and must never be invoked. Use unsigned/synthetic previews; do not disclose real signed URLs. |
| Links present in stored CMS template body/CTA or Brevo HTML/text | Enumerate all separately; do not assume seed coverage implies live coverage. External invite/tracking/one-click URLs require read-only inspection; do not follow links that may unsubscribe, register or send on GET. |

Known frozen root aliases, from `site/legacy.ts`:
`/#top`, `/#main`, `/#title`, `/#journey-title`, `/#practice-title`, `/#guide-title`,
`/#intro-title`, `/#research-title`, `/#results-title`, `/#faq-title`, `/#details-title`,
`/#share-title`, `/#journey`, `/#practice`, `/#intro-evening`, `/#research`,
`/#previous-results`, `/#previous-immediate`, `/#previous-challenge`, `/#faq`, `/#details`.
Browser-check that every alias retains its query/UTM and fragment while reaching
`/courses/masa-banishima`. Fragments are not sent to the server; verify the client bridge, not an
imaginary HTTP redirect. Bare `/` (including UTM-only URLs) remains home and cannot identify an old
journey intent: any frozen email that expects the journey from a bare origin is an explicit blocker.

Read-only Brevo API audit in this task: transactional templates returned zero, campaign read failed.
Frozen campaign exports, historical sent-message URLs, tracking redirects and account completeness
are therefore **not verified**. Do not change campaign HTML, template status, automation, sender,
webhook, DNS, tracking or any Brevo setting to resolve this audit. Get owner-authorized read-only
exports, enumerate every link, then record intended/final destinations and anchor results before
release approval. No test email is needed or authorized.

Existing read-only runners: `ops/qa/portal-navigation.cjs`, `site-content.cjs`,
`course-catalog.cjs`, `journey-cms.cjs`. Use their committed versions and required baseline files;
do not install/replace VPS QA files in this task. Review output and screenshots at 390/1280 in light
and dark, RTL, no overflow, decoded images, navigation and zero serious/critical axe findings.
The broad post-deploy runner includes mutation checks, so it is not implicitly authorized for this
read-only investigation.

## 7. Rollback and final authorization record

Before approval, name the operator, old/new immutable web and worker SHAs, verified backup path and
checksum/off-host copy, seed runner/version and created/changed CMS IDs, env-name checklist,
migration ledger, smoke evidence, sending-disabled verification and write-quiescence/recovery point.
Resolve every blocking prerequisite above. Aharon then gives one explicit approval for that concrete
package; any sending enablement, Brevo edits or unapproved data deletion remains a separate stop.

| Layer | Rollback procedure after explicit owner approval |
| --- | --- |
| Code | If schema-compatible, manually redeploy the recorded pre-release web SHA and the recorded worker SHA, one at a time, cache option `do_not_clear`, sending kept disabled. Verify health, heartbeat and old route behavior. Keep the candidate and logs for diagnosis; no force push/reset of shared branches. |
| Migrations | Prefer retaining additive tables/columns while rolling back compatible code. Never run blanket `migrate:down`: these downs drop CMS/version tables, catalog fields and preview provenance and replace a survey-lock function. If incompatible, stop traffic/writes only under the approved incident plan; restore the verified pre-release dump to a separately approved replacement DB, verify it, then explicitly approve switching the connection. A full restore loses post-backup writes; reconcile them first. No destructive DB command is pre-authorized by this document. |
| CMS seed | Restore affected documents from CMS version history or the recorded before-images under explicit approval. Seed rollback is not a generic delete: the seed may create pages/menus/catalog entries and fill existing CTA/article/menu gaps. Preserve editor changes; retain unused additive rows/mark hidden only with approval. Never delete existing courses/users/enrollments or touch course 4. Do not use a whole-DB restore solely to remove new marketing pages. |
| Env/services | Record previous configuration securely by name/version reference, never in this doc. Revert only explicitly approved changed names; keep sending disabled and preserve Brevo settings and existing Grow behavior. Worker/code rollback uses the existing service; do not delete services, change cron, backup jobs, timers, allowlists or retention. Any production env switch still requires Aharon's approval. |

Task evidence lives in `/root/kod-157`: snapshot/tree and PR-membership inventory, hotfix diff,
read-only names/safety/link audit, `dryrun.log`, independent review, CI/gate and final report.
The documentation may be independently CLEAN while production remains HOLD. No passage here
asserts that the older-schema migration/seed rehearsal, production backup, frozen-link audit or
release execution has passed. The current-staging result is recorded separately above.


### tasks#126 second slice: cohort identity foundation (not activation)

Cohort membership must be recorded explicitly, never inferred from course readiness.
This slice adds internal, immutable enrollment/template/send bindings. An enrollment
may belong to more than one cohort without replacing its course-wide portal access.
Each cohort has its own logical template key and its own physical template record;
the existing course/key and template/user uniqueness rules remain intact. Composite
foreign keys reject cross-course, cross-cohort and cross-learner send bindings.
Existing enrollments, templates and send history are not assigned to a cohort.

These tables have no writable Payload collection or endpoint. Masa delivery remains
denied by emails/policy.ts. Follow-up work must atomically write bindings with new
records, apply cohort readiness at every delivery boundary behind a new default-off
Masa switch, and implement deployment-fixed cutoff, Admin dry-run/approval/revocation
and approved-copy draft generation. No catch-up is authorized or implemented. Do not
activate or release this foundation as a complete automatic sender. December
legacy templates and pending/failed/unknown/sending records remain untouched.

Masa gate (#126): ship web/outbox with `EMAIL_MASA_ENABLED` unset/off. After separately approved deployment, use the Admin Course email preview gate to create source-supplied drafts, approve copy, inspect counts and approve readiness. First readiness approval is the fixed enrollment cutoff; older members are excluded permanently (no catch-up). Do not preapprove on a hosted database before deployment. Missing/ambiguous current cohort dates block email binding, while existing enrollment behavior is preserved. Verify current hosted CMS and runtime ACLs before activation. No deployment, env mutation or activation is authorized by the implementation PR.

### Completed tasks#76 release on later production deploys

The committed `course_release_backups` row for `tasks76-prod-2026-12-28`
marks completion of the one-time release. Production seed preflight checks that
marker before enforcing the release-only environment assertion; completed releases
skip the assertion and release step, allowing later launch flags. Normal content
and chronic-dehydration seeds still run. Without the marker, the original release
assertion remains required before seeding, and is checked again under the release
transaction lock before any release writes. Marker lookup failures halt deployment
through the existing sanitized diagnostics.
