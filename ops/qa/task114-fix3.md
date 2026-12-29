# Task114 fix3: optional per-course waitlist headline

Use Node 24.22.3 and the fixed repository's retained dependencies. No live
resources or submissions. The runner refuses occupied 55494/8994, creates a new
PostgreSQL container, and stops only its owned app/container, retaining data.
Set HOME=/root, TMPDIR to the job's tmp and TASK114_SHOTS to its shots directory.
Run `node ops/qa/task114-fix3-run-local.cjs` in a uniquely named systemd unit.
All stored process logs are piped through task-wrapper.py mask. Do not copy raw
logs or fixture credentials. The existing env guard excludes dotenv and external
connections; email sending and conversion remain disabled in the disposable app.

1. Apply the registered forward migration against the frozen, provenance-hashed
   origin/develop old SQL
   and real old headline/cohort data. Verify fail-closed missing/duplicate target,
   immutable backup on rerun, stable revision, other configs/courses and contacts
   unchanged, restored authorization guard, bounds, and forward-only down.
2. Seed the existing task114 fixture plus the new migration and build/start the
   real production Next app on loopback.
3. Visit actual Masa waitlist at 390x844 and 1280x900, light/dark RTL. Confirm no
   old headline or cohort label/separator, one nonempty native context h1, no
   overflow/guillemets. Capture empty and actual server-validation-error states.
   Only invalid local synthetic form input is submitted by this fix3 runner.
4. Capture Water BEFORE/AFTER using origin/develop's actual async page source via
   git show in memory, and current actual async page, with only IO mocked. Assert
   byte-identical rendered main markup and exact screenshot SHA256 equality in
   all four viewport/theme cells. Existing CSS is checked as an unchanged prefix.
   This comparison uses the real Next shell/CSS/assets with scripts removed.
   It is an isolated page-render fixture, not a fully hydrated Water app proof:
   Water's release-origin policy intentionally rejects local app environments.
5. Require all 16 screenshots and fix3-manifest.json; every cell records h1,
   overflow, guillemets, RTL and SHA256. No staging/prod configuration is changed.

Complementary unit regressions render the actual async page (real publicCourse)
for empty/whitespace/null defensive read, nonempty copy, selected/configured/no
cohort, invalid cohort, and exact Water/other-course baseline markup. The real
Admin component loads/saves/reloads an empty headline without default fallback.

Writer/reviewer gate: independent fresh Codex review is mandatory before merge.
No commits, pushes, PRs, deployments, external messages or live submissions are
performed by this runner. Before you or another bot send an email or message to
anyone outside the team, buy, publish, or delete something, stop and ask for
approval unless the brief explicitly states Aharon approved that exact action.

Unit/DB regressions use narrow frozen baseline fixtures with SHA256 provenance,
so shallow CI checkouts need no origin/develop ref. Local visual QA still uses
git show origin/develop in memory for the requested BEFORE source.
