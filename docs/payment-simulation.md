# Permanent Staging payment simulation (tasks#119)

This is a test-learner payment adapter, not a payment provider. No deploy or
Staging configuration/database change was performed by the implementation job.

## Enable after review

Keep `EMAIL_SENDING_ENABLED=false`. Set `PAYMENT_SIMULATION_ENABLED=true` and
explicit `APP_ENV=staging` on the existing tdspace Staging service. The code also
requires Render's own `RENDER=true`, `RENDER_SERVICE_ID=srv-dc3itaq9lscs73b26tl0`
and `RENDER_EXTERNAL_HOSTNAME=tdspace.onrender.com`; do not manually spoof these.
This stricter identity check deliberately rejects a new/copied Render service.
`GROW_ENABLED` and Grow credentials are ignored while the simulation is active.
Do not change email, email-test-send or conversion-transport flags.

With conversion configured, retain `WAITLIST_CONVERSION_ENABLED=true` and its
existing restricted runtime/database prerequisites. A test learner must have
`testUser=true` and an authenticated, verified Google learner session on Staging.
Other users cannot use the simulator. The password-session seam exists only in
the explicitly opted-in local proof environment, never Staging or production.

Open `/courses/masa-banishima/payment-simulation`. The ordinary conversion link
`/courses/masa-banishima/consent` also selects this entry for an authenticated test
learner while simulation is active. Complete the approved consent, then choose
`Success` or `Failure`. The result page is derived from persisted payment state;
URLs and GETs never grant access. Success exposes the existing welcome link.
Failure creates a simulated unpaid payment and grants no enrollment. Starting
again creates a new attempt; a terminal intent cannot change outcome on replay.

## Date prerequisite and restored data

Only the simulator applies an in-memory projection with Masa's
`paymentRequiresDates=false`. It does not update the course schedule, dates,
public free-registration page, public CTA, coupon path or ordinary resolver.
Archive/pause, force-closed, valid reviewed commerce/price/currency,
consent/screening, authenticated identity, conversion authority, invitation
expiry and opening revision remain enforced. The simulator is not a fixture that
invents dates or creates demo courses on Staging.

The existing course must have published landing/consent configuration and
reconciled intent-required commerce. For waitlist conversion, configure/open the
existing offering through its approved Admin workflow and use its eligible
invitation. Only the missing-date prerequisite is waived by the simulation.
A restored database missing commerce, approved policy or invitation prerequisites
fails closed; restore those normal configuration records through the existing
workflow. They are not inferred, automatically published or fabricated by the
simulator. The code, entry routes and guard survive every deploy and normal DB
replacement; no ephemeral database switch or one-off script enables them. Apply
normal repo migrations to a replacement DB. No new migration is needed here.

## Intake, audit and isolation

The server loads an owned, persisted intent and constructs the receipt from its
amount, course, page and consent identity. It calls `grow/intake.ts`
`processGrowPayment`, the same function as the webhook, with a trusted internal
simulation verification context. The real provider's unproven correlation
adapter remains closed. Browser-supplied receipt metadata cannot select this
context. Successful conversion links payment/enrollment to the checkout and
calls the existing `settleCheckout` in the same transaction, converting the
waitlist entry and redeeming the invitation. A settlement error rolls back all
access/payment changes. Failure releases the pending invitation for a new
attempt without converting the waitlist entry.

Durable existing fields mark provenance: `webhook_inbox.provider=payment_simulation`
and `payments.provider=simulation`, with `simulation:` transaction/reference
namespaces. Payload Admin already displays Provider in English; no new column
or destructive migration is required. Generic Grow retry excludes simulated
payments; use a new simulation after failure. The original intent's terminal
payment remains immutable. No Grow approval is queued. Both Grow configuration
and the final transport reject outbound sends while simulation is active,
including previously cached credentials. Legacy Grow redirects are refused.
Email enrollment events remain subject to the existing disabled outbox policy;
this feature never enables email sending or changes #101's allowlist/cutoff.
Rate limits are keyed to the authenticated synthetic learner and their email.

## Production hard block

There is no Payload setting to enable simulation. `APP_ENV=production` always
returns false regardless of flags. Missing/unknown APP_ENV, legacy-only staging
markers, wrong service identity, absent opt-in or emails not explicitly disabled
also reject it. Guards execute on pages, mutations and service/intake entry
points. Production cannot activate the adapter via a query, form or DB field.

## Disposable local proof

Use Node 24.22.3, the fixed checkout and a NEW disposable PostgreSQL16 database
at `127.0.0.1:55519/task119` (or `task119_<suffix>`), user `task119`. Never use an
ambient remote DATABASE_URL. Set explicit `APP_ENV=local`,
`PAYMENT_SIMULATION_ENABLED=true`, `PAYLOAD_LOCAL_BENCHMARK=1`,
`EMAIL_SENDING_ENABLED=false`, `EMAIL_TEST_SEND_ENABLED=false`,
`WAITLIST_ENABLED=true`, `WAITLIST_CONVERSION_ENABLED=false` for owner schema
initialization, `SERVER_URL=NEXT_PUBLIC_SERVER_URL=WAITLIST_ORIGIN=http://127.0.0.1:8919`,
`WAITLIST_EXCLUDED_EMAILS=excluded@example.invalid`, local-only PAYLOAD_SECRET
and WAITLIST_RATE_SECRET (32+ characters), and absolute TASK119_FIXTURES and
TASK119_SHOTS evidence paths. Use a dedicated PAYLOAD_PROOF_DIST and job TMPDIR.
`NODE_ENV=test` is also an allowed local capability; hosted local markers deny.
Use `NODE_OPTIONS=--require=$PWD/.github/scripts/ci-loopback.cjs` to block outbound
TCP, and keep `GROW_ENABLED=true` plus synthetic credentials for the negative test.

Run `node node_modules/payload/bin.js run tests/payment-simulation-fixture.ts`
once against the fresh DB. It runs actual intake/conversion integration assertions
and records synthetic browser users. Then run
`node node_modules/payload/bin.js run tests/payment-simulation-local-server.ts`.
This test-only custom Next server initializes local owner schema before enabling
conversion commands in its process; it never changes the application's restricted
runtime check. Its unrelated local navigation fixture lets the shared signed-in
shell render before access to Masa exists. Neither test fixture is imported or
seeded by Staging startup. Run `node ops/qa/payment-simulation.cjs` (also installed
as `/srv/ops/qa/payment-simulation.cjs`), using the QA package's Playwright.
The runner refuses all remote/other DB origins and blocks external browser
requests. It verifies conversion links, outcomes/access, markers, waitlist state,
CSRF, keyboard interactions, light/dark and 390x844/1280 screenshots. Retain the
DB and evidence for review; stop only the resources created by this invocation.
All UI labels added by this feature are technical English. No Hebrew copy is
awaiting approval.
