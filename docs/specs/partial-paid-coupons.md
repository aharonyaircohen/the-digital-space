# Partial paid coupons (tasks#146)

Admin Coupons has an optional **Final price (agorot)**. Empty retains full-scholarship redemption; `100` means a final price of 1 ILS. No percentage field is needed for this release. Course, active flag, expiry, maximum uses and an optional normalized signed-in-account email restriction apply. Deactivate rather than delete. Existing full scholarships retain their immediate, payment-free enrollment path.

The course list-price guard remains 36000 agorot / ILS. A discounted intent pins that list price, coupon ID/code and expected final amount. Coupon row locking serializes reservation checks; created/review intents reserve capacity, and successful approved settlement consumes it once. Uncertain/expired reservations are deliberately retained for operator reconciliation; automatic recycling could issue a second payable link. Admin cannot lower maximum uses below uses plus reservations, or change course/final price while reservations exist. Deactivation blocks new claims while existing links honor their pinned terms.

The existing consent form accepts the code. Discounted checkouts return to the authenticated consent route with `?intent=<uuid>` to display the final price before following the bound Grow link. Only the matching learner/course can read this confirmation; browser prices and destinations are never authority. Invalid, inactive, exhausted, expired and wrong-account codes share the existing neutral public error. No new Hebrew copy is introduced.

Callbacks require the private notify token, immutable reference and link-process pair, exact intent amount, ILS, valid paid fields, current learner/course/cohort authority and successful scenario A approval. Approval runs inside the serialized settlement transaction (bounded to 20 seconds): failure commits no access or coupon use. External approval and a database commit cannot be one distributed transaction; a lost response or DB failure may require repeating the same approval, while DB idempotency prevents duplicate enrollment/redemption. Historical intents without a final amount retain their stored list price. Review evidence records the callback amount and coupon; Admin Payments includes a nonblocking **Paid amount differs from list price** flag.

Consent policy JSON supports optional `checkboxLabel`. A nonblank label renders the full `wording` body above the required unchecked checkbox, preserving newlines; empty/absent labels preserve the original rendering. Consent evidence saves body plus label; the intent snapshot retains the separate fields. Publish a new approved policy revision; existing policies and marketing consent are unchanged.

## Operator prerequisites (no hosted changes performed by this PR)

**Migration:** `20261231_150000_partial_paid_coupons` is additive, repeatable, reversible, and does no data rewrite. Before any Prod deployment containing this migration, complete the fresh verified manual backup gate in `docs/RELEASE.md`. Rollback removes the new columns and their evidence; back up first and use it only as a deliberate operator action.

**Make scenario B:** replace `expectedAmountMinor == 36000` with integer `100 <= expectedAmountMinor <= 36000`; retain ILS, environment, exact notify URL and `x-grow-make-secret` filters. Also verify the Grow product price mapper is `expectedAmountMinor / 100`, quantity exactly 1 (the checked-in setup example has a literal 360 ILS). A filter-only change would still charge 360 ILS. Keep scenario A's authenticated status/err response contract. No live Make edits are included.

**Provider limit:** the inspected official API documents do not specify a monetary minimum. An example sum of 1 is not merchant-account acceptance evidence. The authorized real 1 ILS test remains necessary.

**Account exclusions:** `WAITLIST_EXCLUDED_EMAILS` is a reporting/dispatch exclusion, not a public paid-checkout account denylist. A verified Google learner can use public registration without a waitlist entry when registration is open. No production account or environment was inspected or modified here.

## QA

Run `npm run lint`, `npm run typecheck`, `npm run test:unit`, and `bash tests/run-masa-journey.sh` with Node 24.22.3 and TMPDIR under the job directory. The DB runner uses only an owned disposable PostgreSQL container and mock Make; it covers last-use concurrency, approval failure, replay, binding/amount/currency rejection, actual paid evidence, restrictions, deactivation, expiry, full scholarships, consent evidence and migration up/up/down/up.

Offline browser proof: `T146_REPO=$PWD T146_JOB=<job> node ops/qa/partial-coupons-local.cjs` (Playwright from `/srv/ops/qa`). It renders the actual shared route with synthetic data at 390/1280, light/dark, checks split/fallback consent, unchecked controls, final 1 ILS price and overflow, and blocks provider traffic. The same runner can be installed under `/srv/ops/qa` after review.

Before release, separately verify existing hosted CMS policy data, actual Google sign-in, Make B mapping, and the authorized real 1 ILS approval. This job explicitly excludes Staging/Prod, so offline fixtures do not satisfy that hosted release gate.
