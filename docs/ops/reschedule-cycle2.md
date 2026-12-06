# Cycle 2 reschedule ops (N1)

One-input reschedule CLI for the masa-banishima cycle 2. Default mode never mutates. Future schedule only.

## Safety

- Errors use fixed codes/messages only; raw errors, stacks, and connection strings are never printed.
- Before anything is sent outside the team, stop and get explicit approval.
- Future Chief/Aharon approval is required for production writes; none are performed in this task.

## Input

`--start YYYY-MM-DD --time HH:MM --intro "YYYY-MM-DD HH:MM"`. All instants resolve via `Intl` `Asia/Jerusalem`; DST gaps/overlaps and invalid wall times are rejected.

## Required final behavior

- Default input-only dry run: read-only DB diff plus code report. DB runs inside `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, verifies `SHOW transaction_read_only`, ends with `ROLLBACK`; success line is `N1-DRYRUN-DONE readOnly=true rolledBack=true`.
- `--code-only`: local source report, no DB, no writes; `--emit-code-patch DIR` writes `reschedule-cycle2.patch` only and never touches the repo. Body/title/landing copy are reported as approval or deferred, never applied.
- `--db-only`: DB only, no source report (for Render one-offs).

## Schedule rules (seven evenings)

- Seven consecutive evenings at input time; day-N morning `08:00` next calendar day with null `send_until` (keeps `defaultWindowHours=12` elapsed-hours rule, deadline usually 20:00).
- Reminder 30 elapsed minutes before each evening to session start.
- Opening: first-date `12:00` -> evening7 start; closing: start+7d `12:00` -> start+14d `12:00`; `survey_after_opens_at` = closing send_at.
- Welcome per actual seed: `start+7 days 23:00` (calendar day after evening7 at 23:00). Task text "evening7+2h" is wrong: evening7 is start+6 at input time (e.g. 13.12 21:00); actual seed is 14.12 23:00. Preserve actual seed.
- Intro cutoff: intro + 2 elapsed hours.

## Plan, opt-ins, apply

- `--save-plan FILE` is an explicit artifact in DB mode. Future `--apply --confirm=HASH --plan FILE` needs `RESCHEDULE_ALLOW_APPLY=yes`, saved snapshot hash, one transaction with locks and stale snapshot refusal; all-or-nothing.
- Opt-ins `--require-survey` and `--link-lessons --lesson-map "day-1:ID,..."` are part of the plan hash; mappings are validated same course / published / shifted `publish_at` strictly before day-N deadline. No lessons created or guessed; without map: `no lesson yet for day-N: link after recording N`.
- No body/title apply even with flag; proposals need Aharon text approval; hidden landing copy waits for `courseDatesAnnounced`.

## DB plan details

- Plan hash covers canonical input / options / snapshot / steps. Plan snapshot stores the exact old state.
- Dry-run diff covers all 17 templates (welcome/opening/day1..7/reminder1..7/closing): counts, keys, old -> new for timestamp changes; missing/extra key findings; blocked plans report clearly.
- Only allowlisted SELECTs/columns are used; counts/keys/timestamps/flags only — no PII, senders, recipients, accounts.

## T14 and standalone

- `/srv/ops/readiness/t14-readiness.mjs` sha `afdcf935`: print replacement `EXPECTED_TIMES` object (17 keys, welcome deadline object) with `new Date(ISO)` entries; tool checks repo readiness copies but never changes the VPS; include oldloop removal note.
- `--emit-standalone FILE`: standalone NodeESM (deployed outbox Node 24 + pg, no TS imports). Source transported base64+gzip into `/tmp` INSIDE RENDER ONLY and run from `/opt/render/project/src` or deployed app cwd (pg resolved there). Credentials passed by secure API client, never printed, no secret values. Render logs API `resource=jobid` only; success `N1-DRYRUN-DONE readOnly=true rolledBack=true`.

## Commands

Sanity input: `2026-12-07`, time `21:00`, intro `2026-12-06 20:00`. Future EXAMPLE ONLY: `2027-01-04`, time `21:00`, intro `2027-01-03 20:00`.

Examples use paths under `/workspace/kod-n1/work` (sharedbox). Secure ops runner for Render API; never print secrets or curl output containing them.

```sh
node scripts/reschedule-cycle2/cli.mjs --start 2026-12-07 --time 21:00 --intro '2026-12-06 20:00'
node scripts/reschedule-cycle2/cli.mjs --db --start 2026-12-07 --time 21:00 --intro '2026-12-06 20:00'
node scripts/reschedule-cycle2/cli.mjs --db-only --start 2026-12-07 --time 21:00 --intro '2026-12-06 20:00' --save-plan /workspace/kod-n1/work/plan.json
node scripts/reschedule-cycle2/cli.mjs --code-only --start 2026-12-07 --time 21:00 --intro '2026-12-06 20:00'
node scripts/reschedule-cycle2/cli.mjs --emit-code-patch /workspace/kod-n1/work/n1-patch --start 2026-12-07 --time 21:00 --intro '2026-12-06 20:00'
# Future only, after Chief/Aharon approval; repeat the plan's opt-ins on apply.
RESCHEDULE_ALLOW_APPLY=yes node scripts/reschedule-cycle2/cli.mjs --apply --confirm=HASH --plan=FILE
# #173 opt-in dry-run, creating a reviewable saved plan:
node scripts/reschedule-cycle2/cli.mjs --start YYYY-MM-DD --time HH:MM --intro 'YYYY-MM-DD HH:MM' --require-survey --save-plan FILE
# #172 after recording N exists: use only its verified same-course lesson ID.
node scripts/reschedule-cycle2/cli.mjs --start YYYY-MM-DD --time HH:MM --intro 'YYYY-MM-DD HH:MM' --link-lessons --lesson-map 'day-1:VERIFIED_ID' --save-plan FILE
node scripts/reschedule-cycle2/cli.mjs --emit-standalone /workspace/kod-n1/work/reschedule-cycle2.mjs
```

## Hard limits

- No prod or staging apply ever in this task; no email/Brevo/env changes, deploy, merge; no courses 17530/17532; current seed/code dates unchanged by this PR.
- Future Chief/Aharon approval required for production writes; never performed here.
- Tests: `node --test tests/reschedule-cycle2.test.mjs` (mocked pg only).

## Render one-off procedure (read-only)

Find `tdspace-outbox` by name using `GET /v1/services?limit=50` with the Render API bearer credential supplied from the operator environment. Inspect only service names/IDs; do not request or print service environment values. Emit the standalone script locally, gzip/base64 its bytes, and supply a static `startCommand` to `POST /v1/services/{outboxServiceId}/jobs`. The command decodes the script to a temporary file **inside Render**, changes to the deployed app directory (where `pg` is installed), and runs:

```sh
node /tmp/reschedule-cycle2.mjs --db-only --start 2026-12-07 --time 21:00 --intro '2026-12-06 20:00'
# EXAMPLE ONLY, not an approved schedule:
node /tmp/reschedule-cycle2.mjs --db-only --start 2027-01-04 --time 21:00 --intro '2027-01-03 20:00'
```

Poll `GET /v1/services/{outboxServiceId}/jobs/{jobId}`. Retrieve logs with `GET /v1/logs?ownerId=OWNER_ID&resource=JOB_ID&direction=forward&limit=1000`, following pagination. Fetch only the job resource, never general service logs. Retain counts, template keys, timestamps and flags; require status `succeeded` and the final rollback marker. If logs cannot be retrieved, stop and report the blocker. Do not delete jobs, deploy the PR, run apply, or alter service settings. A one-off runs the deployed image, so fetching the branch on the service is unnecessary.
