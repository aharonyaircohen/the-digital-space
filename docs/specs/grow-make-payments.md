# Minimal Grow / Make payments — tasks#130

Spec only: tens of payments per month, not a payment platform.
Masa stage A: **360 ILS / 36000 agorot**, one regular credit-card payment.
No implementation, provider call, activation, merge or release is authorized here.

## Decisions — Chief, 30 December 2026

- Callback bearer-secret trust is accepted, as with the existing webhook; Grow supplies no signature.
- Use Make's free plan only: 1000 monthly credits, at most two active scenarios.
- Stop creating links at **800 total organization credits**; no paid upgrade.
- Exceptions go to manual review, with no automatic access or refund.
- Consume the queued sandbox proof through a controlled sandbox run of A; no manual deletion.
- Send public copy and live opening to Aharon before release.
- `GROW_MAKE_REQUIRE_MOBILE=true` was approved on **30.12.2026 at 18:51** for the **Grow/Make consent form only**; waitlist/pre-registration is unchanged.
- No live opening before **10 January 2027**; the date does not authorize opening.

## One flow, two small scenarios

The app owns identity, eligibility, consent, intents, payment validation and access.
Make holds the Grow connection; Grow hosts checkout. Browser redirects prove nothing.
Grow returns to `successUrl` after the payer clicks **"אישור"**.

1. Under existing offering checks, commit a pending intent with the authenticated learner,
   immutable consent/commercial snapshot, expected amount/currency and environment.
   Generate a unique 32-character lowercase hex reference from 16 random bytes;
   separately generate a per-link 32-byte random secret and store its hash.
2. Call scenario **B** synchronously over HTTPS with a shared-secret header.
   Send the reference as `registrationId` / Grow `customFields.cField1`, validated payer
   fields, server-selected product/amount and the per-link secret application notify URL.
   B runs **Create Payment Link**, then returns structured JSON with the payment URL
   and paymentLinkProcessId/paymentLinkProcessToken. Store the binding before showing the URL.
3. Grow POSTs directly to `https://<app-origin>/api/webhooks/grow-make/<secret>`.
   The app verifies the secret, reference, stored process binding, amount and status.
   In one DB transaction, record the payment decision and grant eligible access once.
4. After that commit, the app calls scenario **A** over HTTPS with its own shared-secret
   header and only the fields required by **Approve Transaction**.
   A only executes that Grow action and returns its result; it never calls the app.
5. If approval fails or times out, retain the committed payment/access decision.
   Grow redelivery causes another approval attempt, without reprocessing the transaction.
   Persist approval success; an identical redelivery after success needs no new approval.

There is no app → A → app hop, durable job system, credit ledger or encrypted token vault.
No automatic creation retry, refund, new charge or provider information lookup is needed.

## Small adapter and creation contract

Keep the reference adapter in **`offering/provider.ts`**, alongside existing provider contracts.
It constructs/validates creation data and normalizes callback reference and process binding;
existing offering/store logic still owns eligibility, transactions and enrollment.
Do not hold a DB transaction or course lock while calling Make.

B input includes contract version, environment, intent ID, reference, payer name/email/phone,
server-authoritative amount/product and notify URL. Never take amount, connection, environment,
return destination or notify destination from browser input. Use sending mode `none`.
Require email (sandbox creation without it failed); retain existing name validation.
Reuse the existing consent phone field and phone utilities for the approved Grow/Make-only Israeli-mobile rule;
do not add another phone field or change waitlist requirements. No unapproved public copy.

B must echo intent/reference/environment and return JSON containing an HTTPS payment URL
on the configured Grow host and the exact creation IDs/tokens needed for callback binding.
Bind creation and callback only on `paymentLinkProcessId/paymentLinkProcessToken`.
Create Payment Link returns that pair and `url`; `processId/processToken` exist only in
the callback and are different values. Confirm the payment-link pair matches in sandbox.
Missing IDs, mismatched echoes, invalid URL, plain `Accepted`, errors or timeout mean no
usable link. Mark the intent for manual review; do not retry an uncertain creation.
Serialize creation for an intent; refresh reuses its stored link, never creates a second one.
A callback before creation binding is stored also goes to review, without automatic access.

## Callback validation and one-time processing

- Require POST with a bounded body (64 KiB); support captured form encoding and JSON.
  Reject malformed or duplicate/conflicting fields. Never identify a learner by payer email.
- Hash the URL secret, look up its intent and compare safely. Invalid secrets receive a
  generic rejection; no payment write or approval. Redact the entire secret URL from logs.
- Require the exact reference, environment and proven creation process IDs/tokens.
  A reference is correlation, not authentication. No email or fixed-page fallback.
- Require successful outer status, `statusCode=2`, `transactionTypeId=1`, regular charge,
  `paymentType=2`, `paymentsNum=0`, `allPaymentsNum=1`, and exactly **36000 agorot**.
  Parse decimals exactly; bind currency to the stored ILS creation configuration.
  Status text and browser success URLs are not evidence.
- Use a unique `(provider, environment, transactionId)` constraint and lock the intent.
  Payment recording, consuming the intent and existing enrollment effects commit atomically.
  A second transaction cannot consume the same intent. Preserve existing account safeguards.
- An identical duplicate reuses the saved decision and only retries unfinished approval.
  Changed reference, process binding, amount or status is a conflict for manual review.
  Never use a duplicate to reassign access or reinterpret an earlier decision.
- Expired intent (existing 30-minute lifetime), missing consent, failed eligibility,
  unknown binding, nonpaid status, wrong amount or second payment: record safe review metadata;
  no automatic access or refund. An operator owns resolution, with an audit trail.
- Approve only a durably recorded receipt with valid secret/reference/process binding and
  usable approval fields. A bound amount/status/eligibility exception can be acknowledged
  after recording review; acknowledgment means receipt, not permission to grant access.
  Identity conflicts or missing binding never authorize approval.
- DB failure returns a retryable error and never calls A. Valid receipts return success only
  after the decision commits. Approval failure remains unfinished even if HTTP delivery succeeds:
  Grow acknowledgment is Approve Transaction, so Grow redelivery drives the next attempt.

Use the existing payment/inbox primitives rather than a new event pipeline.
Store minimal decision fields, a normalized decision digest, review reason and approval outcome.
Process tokens needed for comparison may be stored as hashes; pass approval-only token/PII fields
from the current authenticated callback to A, without storing raw bodies or approval payloads.
A maps required transaction ID/token, name, phone and asmachta from that receipt.
Do not log secrets, tokens, headers, raw callbacks or payer/card data; restrict Make history access.
Prove repeat approval after success with a lost response in sandbox before activation.
Grow documentation allows up to five redeliveries; after exhaustion an operator resolves
unfinished approval using authorized provider/Make evidence, never automatic re-enrollment.

## Free-plan operation and configuration

One operator checks total monthly organization usage in Make, including sandbox and failures,
and keeps `GROW_MAKE_CREATION_ENABLED` (default false) off at 800 credits or when usage is unknown.
At this volume, manual monitoring and conservative early closure replace automated accounting.
Reserve the remaining credits for approvals/redeliveries; it is not guaranteed retry capacity.
No precise cost-per-payment claim until the two minimal scenarios are measured in sandbox.
If quota runs out, keep direct app receipt processing available; alert the operator about
unfinished approval. No paid upgrade or fallback checkout. Use existing operational review tools.

Keep only A and B active. Sandbox runs use sandbox connections with production creation paused;
never switch a connection under outstanding production callbacks. Simulator uses no Make credits.
Protect both Make webhooks with a shared-secret header checked before provider actions,
using native webhook authentication where supported. Keep URLs/keys server-only; rate-limit ingress
and creation using existing controls. One concurrent execution is acceptable; ten starts
per minute and other unproven native execution constraints are non-blocking recommendations.
A header filter can still consume credits: monitor failures.
Store sanitized, versioned A/B blueprints and field/setup mapping in Git; private connections,
webhook URLs, keys, execution samples and personal data stay outside Git.
Existing connector JSON is evidence, not an importable native blueprint.

## Flag, simulator, migration and cutover

`GROW_MAKE_PAYMENTS_ENABLED` is server-only and **false by default**; it gates new links and
any pending phone requirement. Turning it off must keep callbacks for outstanding links working.
The simulator uses the same adapter/reference, normalized callback and decision contract,
including binding, exact amount, duplicates, review and approval failure; retain staging-only
identity controls, isolated simulated provenance and `EMAIL_SENDING_ENABLED=false`.

Use an additive migration for intent reference/secret hash, link binding, minimal payment/review
fields and approval outcome, extending existing tables where practical. Preserve UUID intent IDs,
existing uniqueness, immutability triggers, consent records and historical payment/access data.
Adapt the existing pre-creation `expected_page_id` constraint without inserting fictional IDs.
New personal-link receipts never enter legacy email matching; existing historical policy remains.
Approved cutover stops new fixed-page links; late/legacy exceptions receive manual review.
Rollback stops new links while retaining outstanding receipt handling. No automatic legacy fallback.

## Short verification and release list

1. Adapter/parser: real sanitized callback fixture, field mapping, exact decimals, malformed inputs.
2. Security: wrong secret/reference/process IDs, unapproved destinations, secret/log/blueprint scans.
3. DB: concurrent duplicates, second transaction, early/late callback, changed evidence; one access grant.
4. Failure: B timeout/`Accepted`, DB failure, A failure/lost response and redelivery without reprocessing.
5. Simulator and additive migration: same decisions, preserved historical access and rollback receipts.
6. Controlled sandbox: prove B → app → A, repeated approval, measured credits; consume queued
   `proof130a` through sandbox A with no learner access and no manual queue deletion.
7. Before release: independent security review, implementation checks, existing Staging CMS
   offering/consent/price/config evidence (fixtures alone insufficient), approved public copy,
   the approved Grow/Make-only mobile requirement and Aharon's live-opening approval. Flags remain off until authorized.

Sources: supplied Grow/Make docs under `/srv/codex/projects/_inputs/grow-make/`, prior tasks#130
report, and [sanitized sandbox fixture](fixtures/sandbox-callback-proof130a.json).
Existing proof is not a secure end-to-end run; all implementation/release checks above remain open.


## Implementation reference (off by default)

The local implementation contract and remaining provider mapping gates are in
[`docs/make/README.md`](../make/README.md). In particular, the supplied creation
schema establishes only `paymentLinkProcessId/paymentLinkProcessToken/url`; bind
only that pair and confirm equality in the sandbox callback. Versioned sanitized
definitions are setup documents, not native importable
Make blueprints or proof of a real sandbox round trip. Implementation does not
activate checkout or authorize the release steps above.
