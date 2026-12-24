# Offering and checkout operations

Courses own commerce, schedule and landing configuration independently of lesson
publication. `resolveCourseOffering` supplies registration state, display price
and local CTA to landing, catalog, journey, consent and coupon checks. All generic
pages render at request time. POST takes a fresh shared course lock; Admin edits
serialize against accepted consent/intent or coupon transactions.

## Expansion and reconciliation

The additive migration retains all original course values, three price authorities
and hashes in `offering_migration_journal`. Existing courses remain on their legacy
path before explicit reconciliation; revision-zero immutable compatibility history
pins the original page/minimum price and covers previously persisted inboxes.
Missing original page/amount goes to review. New courses require intents from
insertion and cannot acquire this compatibility interval. No timestamp supplied
by a browser or unverified provider payload can prove a pre-cutover payment.

Use `reconcileOffering` with the exact journal hashes, actor, approval reference,
captured original effective environment flags/dates/cutoff and reviewed price/page.
It records the manifest once and leaves registration closed. Reconcile only after
comparing verification, landing and journey values; no price is auto-published.
Admin then configures published landing, approved immutable consent revision,
optional approved screening revision, schedule and registration mode. Legacy
columns become projections. Switching to intentRequired is irreversible.

## Approved PR340 scope (20 December 2026)

Chief/Aharon explicitly approved this scope on **20.12.2026 at 16:11 IST**:
real captured Grow fixtures are deferred until integration is approved. PR340
finalization proves application correlation using mocked provider seams with the
real checkout/store, offering verification and authenticated intake orchestration.
It does not approve provider activation or represent a real Grow integration test.
The production `offering/provider.ts` remains explicitly hard-disabled, with no
production gate override. No real Grow calls are needed or permitted for this proof.

## Provider activation limit

**Generic paid redirects are disabled.** `offering/provider.ts` has no proven
reference adapter. No environment flag enables it. Activation needs captured,
reviewed Grow request/redirect/callback round-trip fixtures demonstrating an opaque
reference, including missing/ambiguous-reference cases. Do not invent metadata
support or correlate by email. Pure intent tests exercise pinned course, page, minimum integer amount, expiry,
consent/screening and replay independently of provider transport. The additional
`tests/offering-orchestration.test.mjs` launches an isolated Node module-mock child
that exercises real services with a strict transactional DB seam. It proves
correlated consent/intent creation, pinned receipt identity and price, consumption,
replay rejection, invalid evidence, missing/ambiguous-reference downgrade rejection,
legacy persisted-inbox cutover, unpaid/refund-status handling, disabled-user review,
coupon exclusion from paid checkout, and rollback after partial writes. Consent
wording and marketing choice snapshots remain pinned without promoting account
marketing consent. These are mocked application correlation proofs, not captured
Grow request/redirect/callback fixtures or proof of provider reference support.

Future activation still requires approved integration and reviewed real captured
fixtures demonstrating opaque-reference preservation, missing/ambiguous cases,
and the actual provider payload/status semantics (including refunds). A synthetic
non-paid status in the offline proof is not evidence of real refund delivery.

Full-discount coupons remain a separate transaction: generic consent accepts the
existing coupon field even with paid transport closed. With the provider gate closed,
the page shows the approved payment-unavailable notice and requires a coupon;
the ordinary paid action and price are hidden. The coupon action reuses the
approved scholarship field label. Course/schedule, consent
revision and signed stored screening pass are checked under the course lock.
Approved wording is retained exactly; coupon retries do not consume another use
or promote account marketing consent. Closure and emergency rollback block both
new intents and coupon access. Authenticated accepted receipt reconciliation is
independent of current registration closure.

## Verification and QA

Run pinned Node 24.22.3: `npm run test:unit`, `npm run typecheck`, `npm run lint`.
The normal unit command includes the orchestration child; only that child uses
`--experimental-test-module-mocks`. For detailed assertions, run
`node --experimental-test-module-mocks --test tests/helpers/offering-orchestration.mjs`.
Unexpected SQL fails the strict DB seam. Its transaction snapshots prove service
rollback behavior, not PostgreSQL constraints, locks or concurrency. The existing
disposable-DB proof supplies those schema checks and coupon redemption coverage.
Three-way reconciliation assertions retain disagreeing verification/landing/journey
prices, reject each stale source hash, record the explicit reviewed price decision
and leave registration closed. Existing domain tests explicitly assert half-open
schedule boundaries, the Jerusalem DST jump, invalid schedules, pause/archive and
emergency closure; these are reused rather than duplicated.
CI also runs `tests/run-cms-offering-phase4.sh` as nonroot with PostgreSQL 16 and
an isolated TMPDIR containing `/cms-phase4-proof`. It retains fixture files and
stops only its own postgres process. All email is false and provider calls are
absent. Runtime proof covers Admin authoring without course code, immutable
policies/consents, concurrent revision increments, projection parity, local
constraints across two schema-push restarts, pre-expansion legacy history, cutover, missing-reference rejection,
receipt duplicates, coupon redemption/retry/closure and rollback evidence.
Legacy smoke/Grow proofs explicitly seed pre-expansion records with an owner-only
loopback fixture; ordinary new-course tests retain intentRequired enforcement.

For visual QA, use only a synthetic course in an owned loopback DB. Configure
hero/sections/FAQs/SEO/share image/WhatsApp with existing approved copy and media.
Run `ops/qa/cms-phase4-checkout.cjs` with PHASE4_QA_ORIGIN, PHASE4_QA_SLUG and
PHASE4_QA_OUT; capture 390/1280, RTL, light/dark. Run closed and open/interest
scenarios separately; a single course cannot be open and interest simultaneously.
Verify configured media/FAQ/SEO/WhatsApp, no horizontal overflow, no public Grow
URL, screening redirects and changed policy rejecting a stale signed pass.
The parent reviewer obtains screenshots and independently reviews the exact commit.

Rollback sets `OFFERING_CHECKOUT_CLOSED=true`; retain all tables, journals,
consents, intents and payments. Migration down deliberately refuses destructive
rollback. No real mail, payment API, production records or existing coupons are
needed for these proofs.

Provider-disabled UI regression: `tests/offering-consent-http.test.mjs` serves the
actual route JSX with isolated data seams and verifies required coupon validation.
Use `PHASE4_QA_SCENARIO=provider-disabled` for the browser runner on an open
synthetic offering; it checks the unavailable notice and absence of paid submission.
This HTTP/UI evidence does not substitute for captured Grow correlation proof.
