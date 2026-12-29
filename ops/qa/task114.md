# Task114 local-only registration proof

Run with Node 24.22.3 and the repository's existing dependencies. Docker must have
`postgres:16-bookworm` locally available, and `/srv/ops/qa/node_modules` must provide
Playwright + its installed Chromium. The runner never installs dependencies or
fetches provider data. Run from the existing repository, not a clone:

```sh
export PATH=/srv/codex/toolchains/node-v24.22.3-linux-x64/bin:$PATH
TASK114_SHOTS=/absolute/new/evidence/shots node ops/qa/task114-run-local.cjs
```

The runner refuses either occupied port (55494, 8994); do not stop another task to
make room. It provisions a new task-labeled Docker PostgreSQL container on IPv4
loopback, generates process-only synthetic secrets, runs the fixture/migration
proof, builds a uniquely named Next output and starts the production app. It
stops only its own app/container afterward and retains all data and evidence.
The stdout evidence path contains `fixture.log`, `build.log`, `app.log`,
`browser.log`, synthetic fixture credentials and the screenshot manifest. Never
copy those credentials into a report. No `.env` file is needed or read.

The preload `task114-env-guard.cjs` rejects non-owned application connection
settings, prevents filesystem reads of dotenv files (before Next/Payload startup)
and blocks outbound TCP. Its `TASK114_UNIT=1` mode only supplies dotenv/network
isolation for unit tests that deliberately replace environment settings; it does
not initialize any database. Browser requests are restricted to the exact local
origin. Emails, test sends, conversion and Grow are disabled in process env.

The fixture executes the actual versioned migration up/down on the fresh database
and verifies old phone-only rows are byte-equivalent, then models an earlier
nullable-name/email table in a separate disposable schema to verify the additive
seed preserves those rows too. It tests the revision-checked configuration command
at 0/1/2 stages, CSV escaping and zero sends. It never writes to staging or prod.

`task114-local.cjs` may also be run against those **new owned fixtures only**, using
`TASK114_FIXTURES`, `TASK114_SHOTS` and the same process environment. It resets only
the owned local limiter, changes only the synthetic course's display stages and
submits new test-domain contacts. It verifies:

- Anonymous/learner export denial, admin CSV access and required columns, retained
  phone-only data and spreadsheet formula escaping.
- Five invalid server payloads, native required inputs, honeypot and rate limiting,
  real successful submission and query-only success refusal.
- Closed consent/screening entry points and no Grow/checkout links on the course.
- Exact approved Hebrew on the real catalog and registration routes, RTL, loaded
  fonts and absence of horizontal overflow.
- 40 full-page screenshots: 390x844 and 1280x900 × light/dark × form empty/error/
  success, price stages 0/1/2, course card, course page (including course prices 0/1/2). `manifest.json` maps every
  screenshot and records unchanged user/enrollment/email/payment/event counts.

Independent PM/UX should inspect the screenshots for hierarchy, wrapping, spacing
and contrast. Independent Security must review the final diff/commit separately.
Neither is replaced by the engineer's local proof.
