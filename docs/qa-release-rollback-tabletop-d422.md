# DS-16 / #12 — release and rollback tabletop

Read-only exercise using existing receipts. No Render session used, no deploy/rollback pressed, and no fresh claim about current live state or rollback availability.

## Observed historical run

| Role | Exact commit | Provider evidence |
| --- | --- | --- |
| Previously Live and selected fallback before change | `13bd428e9ddac7e810f43146cfb5b9df4deebf73` | [previous receipt](https://dashboard.render.com/web/srv-dc3itaq9lscs73b26tl0/deploys/dep-dc3tjt6i0phs738hi80g) |
| Reviewed navigation candidate, now last observed Live | `d42200511165b6e4b4b95da7b9779292068a02f9` | [Render receipt](https://dashboard.render.com/web/srv-dc3itaq9lscs73b26tl0/deploys/dep-dc3v3jrl550s73fn5250), Deploy succeeded / Live at 08:49:35 UTC, 26 Nov 2026 |

Scope: tdspace demo only. [Navigation diff](https://github.com/aharonyaircohen/the-digital-space/compare/13bd428e9ddac7e810f43146cfb5b9df4deebf73...d42200511165b6e4b4b95da7b9779292068a02f9) is three learner runtime files and two tests, with no migration/config/auth files. Recorded deployment log had zero outstanding migrations before successful startup. [Independent local QA of both journeys](https://github.com/aharonyaircohen/the-digital-space/issues/13) also covered [document navigation / exact PDF](https://github.com/aharonyaircohen/the-digital-space/issues/14). Historical hosted smoke: `/healthz` was `ok`, guest deep lesson routed to login with exact target, private sample remained protected, public overview remained unavailable, distinct Google learner/admin entry appeared. No hosted Google round trip, YouTube playback, or full authenticated hosted journey was claimed.

## Tabletop decisions

1. **Candidate pending, fallback still Live:** no duplicate deploy and no rollback. Save a single provider receipt, check its terminal state, and retain the old verified result. If the status is unknown after transport failure, recover read access and inspect that receipt, not another deploy action.
2. **Candidate exact and Live, authorized navigation works, smoke green:** stop. No rollback considered necessary. Store tested scope/limits and historical fallback, then update only delivered issue records. Do not promote any unrelated branches.
3. **Candidate exact and Live but a severe regression occurs** (health repeatedly fails after cold-start allowance, relevant sign-in entry fails, or guest sees protected content): stop release announcements and log scope, timestamp and sanitized observations. A mere failure to play external video is not enough to classify a platform outage. Verify the same service, candidate and absence of concurrent deployment, then verify the known-good previous exact revision and that its rollback control is currently eligible. For d422 no migration delta is recorded; do not generalize this to another release or attempt to reverse a schema migration.
4. **Rollback eligibility or authority unclear, wrong revision/service, an active competing deploy, or evidence suggests schema/operational state changed:** do not touch settings, data, branches, credentials, or attempt a different route. Engineering owner returns exact blocker to the GM with safe status and next evidence needed. This exercise does not authorize any future rollback.
5. **If an actual authorized recovery is separately necessary:** one technical operator selects the previous exact eligible receipt only. Verify new provider receipt shows exact 13bd Live, and run guest health/sign-in/protection checks before declaring recovered. Preserve logs without secrets or real data; report what remains unverified. Do not claim d422-only navigation is fixed after the rollback.

Owner: technical release operator; independent QA supplies device/auth/content evidence and GM records the decision. No live recovery was performed or tested by this tabletop.
