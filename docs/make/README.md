# Grow/Make contract v1 — tasks#130

Inactive sanitized connector-format A/B definitions accompany the binding
[specification](../specs/grow-make-payments.md). They are setup definitions, not native
Make exports. No webhook URL, credential, private connection or execution sample is in Git.
Only two scenarios may be active. Select and retain the correct Grow environment connection
in both scenarios; never switch it while receipts remain outstanding.

## B: application → Make → CreatePaymentLink → application

HTTPS POST, `Content-Type: application/json`, header `x-grow-make-secret`.
Authenticate the header with native webhook authentication where supported **before**
any Grow action. A filter alone is not a free authentication boundary; failed ingress
can consume credits. Do not copy incoming connection, environment, amount or destinations
into provider settings. Configure one environment per connection.

Input fields: `contractVersion="grow-make-v1"`, `environment="sandbox"|"production"`,
`intentId` (UUID), `registrationId` (32 lowercase hex), `fullName`, `phone`, `email`,
`expectedAmountMinor=36000`, `currency="ILS"`, `notifyUrl` (application-selected
HTTPS origin plus `/api/webhooks/grow-make/<64-lowercase-hex-secret>`).
Name/email come from the consent form checked against the authenticated learner.
Phone uses the existing field; Israeli mobile enforcement requires both feature and
mobile flags. No new public wording is introduced.

Grow mapper: `paymentLinkType=2`, `isActive=1`, `sendingMode=3` (none), `chargeType=1`,
`transactionType=[1]` (card only), `paymentTypes={type:"payments",maxOrCustom:"custom",
paymentsPaymentNum:1}`. One approved stage-A product, price 360 ILS, quantity 1,
`vatType=1`; `cField1=registrationId`. Approved product title is an operator placeholder,
never browser input. Preserve `notifyUrl` exactly. No email/SMS sending or automatic retry.

B response is a JSON object with `status=1`, `err=""`, exact echoes of
`contractVersion/environment/intentId/registrationId`, `paymentUrl`, `processId`,
`processToken`, `paymentLinkProcessId`, `paymentLinkProcessToken`. All four process
fields must be independently evidenced; do not copy one pair into the other.
`paymentUrl` must be HTTPS, without credentials/port/fragment, on the **exact**
`GROW_MAKE_PAYMENT_HOST`. Sandbox allows `sandbox.meshulam.co.il` or `sandbox.grow.link`;
production allows `pay.grow.link`, `secure.meshulam.co.il` or `meshulam.co.il`.
An operator must prove the real host in sandbox before configuring it.
Errors, missing fields, plain `Accepted`, oversized/duplicate-key JSON, timeout or lost
response yield no usable link. The committed intent is retained for review; a refresh
cannot retry B. A valid refresh reuses the already bound link while the intent is active.
No database transaction or course lock spans B.

**Unproven provider mapping is a release gate:** supplied CreatePaymentLink output schema
only documents `paymentLinkProcessId/paymentLinkProcessToken/url`. It does not document
creation-time `processId/processToken`. The captured callback has distinct process IDs;
its zeroed tokens prove neither equality nor a mapping. The adapter deliberately fails
closed until sandbox proves both pairs are available without inventing fields or adding
an unauthorized information lookup. These definitions are not claimed deployable as-is.

## Grow → application

POST JSON or bracket-form encoding, at most 64 KiB, duplicate keys (including escaped JSON
keys), malformed UTF-8/JSON/form escapes and unsupported media types rejected.
The secret hash selects the existing intent; exact reference and both process pairs bind
it to its stored environment. Optional callback environment/currency must agree when supplied.
Outer `status=1`, empty `err`, `statusCode=2`, `transactionTypeId=1`, `paymentType=2`,
`paymentsNum=0`, `allPaymentsNum=1`, `firstPaymentSum=0`, `periodicalPaymentSum=0`,
and exact `sum=360` ILS are required for automatic access. Decimal parsing is exact.
No payer-email matching, browser-success evidence or legacy fallback.

The original sanitized fixture remains unchanged at
`docs/specs/fixtures/sandbox-callback-proof130a.json`. Its historical `proof130a` reference
is intentionally invalid for new 32-hex intents. Tests retain every captured field and
substitute only the new synthetic reference for successful contract checks.

Payment/inbox insertion, intent consumption and existing enrollment machinery share one
transaction. Provider/environment/transaction uniqueness and intent locking serialize
receipts. Review exceptions never grant access. Identity conflicts and unknown binding never
approve. Identical receipts reuse the recorded decision and approval eligibility; changed
evidence conflicts, and another transaction cannot consume the intent. No raw callback,
card data or approval payload is retained. Tokens are hashed; the decision digest includes
hashed approval evidence. Secret paths are suppressed in Next request logs; Sentry uses
its existing allowlist scrubber.

## A: committed application receipt → Make → ApproveTransaction

Same HTTPS/header protection before any Grow action. Input consists **only** of
`transactionId`, `transactionToken`, `fullName`, `payerPhone`, `asmachta` from the currently
authenticated receipt. No app callback hop. Return JSON `{status:1,err:""}` only when Grow
approval succeeded; other responses remain unfinished. Use JSON-safe response construction.

A runs after commit. Failed/lost responses persist `approval_outcome=failed` and increment
attempts; Grow redelivery retries A without enrollment/payment replay. Successful outcomes
are retained and never downgraded by a concurrent failure. After success, identical later
receipts need no A. Concurrent in-flight receipts may both acknowledge the same transaction;
provider idempotency, including success with a lost response, must be proved in sandbox.
After Grow exhausts redeliveries, operators resolve unfinished approval from authorized
provider evidence. No durable jobs, automatic refund or automatic re-enrollment.

## Operation, rollback and flags

Server-only variables (none `NEXT_PUBLIC`): `GROW_MAKE_PAYMENTS_ENABLED` (default false),
`GROW_MAKE_ENVIRONMENT`, `GROW_MAKE_PAYMENT_HOST`, `GROW_MAKE_B_URL`, `GROW_MAKE_A_URL`,
`GROW_MAKE_HEADER_SECRET` (32–256 URL-safe characters), `GROW_MAKE_NOTIFY_ORIGIN`
(must equal `SERVER_URL`), `GROW_MAKE_CREATION_ENABLED` (default false),
`GROW_MAKE_REQUIRE_MOBILE` (default false), `GROW_MAKE_MONTHLY_CREDIT_CAP` (default 800,
maximum 800), `GROW_MAKE_MONTHLY_USAGE`, `GROW_MAKE_USAGE_MONTH` (UTC `YYYY-MM`).

One operator reads **total organization usage**, including sandbox, failures and unrelated
activity, updates the current-month usage snapshot and switches creation off at 800 or
when usage is unknown. Missing/stale-month snapshots close creation. This is manual monitoring,
not an estimated per-link ledger or a guarantee against usage increasing after a snapshot.
Monitor often and close early; reserve headroom for approvals. Never purchase an upgrade.

Rollback disables new creation/mobile/Admin visibility with the main flag. Keep environment,
A URL and header secret unchanged for outstanding receipts. Callback intake has no feature
flag gate; A transport verifies the stored environment equals its configured environment.
With simulator capability active, real A/B transports remain disabled. Simulator receipts
use shared normalization/decision code only when the Grow/Make flag is on, retaining
`payment_simulation` inbox and `simulation` payment provenance and the original off behavior.

Manual review uses the existing Payments Admin (English/LTR), `growMakeReviewReason`,
`approvalOutcome`, `approvalAttempts`, plus retained unbound `checkout_intents.status=review`.
The added Admin fields are hidden with the main flag off. No automatic exception resolution.

## Activation gates

Independent exact-commit security review; provider process-pair mapping and actual host;
controlled sandbox B → app → A and repeated approval after lost response; measured credits;
queued `proof130a` handled through authorized sandbox A without learner access; existing
staging CMS readiness/price/consent reconciliation; approved copy/mobile decision and explicit
opening authorization (never before 10 January 2027). Current restored Masa is ID 8,
520 ILS, interest mode, with no consent policy: it is not ready for stage-A checkout.
No existing CMS data is changed to bypass these gates.

## Versioned security setup semantics

The two JSON files are connector/setup documents, **not native blueprints**. Their action
filters are executable locally via `definition-evaluator.mjs`: all conditions in the single
AND group must pass before Grow. Capture the literal `x-grow-make-secret` header, compare
it to the privately configured secret, and reject missing/wrong values. Never expose the
secret as request data. B also requires the privately configured environment, fixed HTTPS
notify origin and exact raw `/api/webhooks/grow-make/[a-f0-9]{64}` path, without query,
fragment, encoding, credentials or port. The amount/product remain fixed. Translate these
conditions to native filters and verify actual header capture/field paths in authorized
sandbox setup; local evaluator tests do not establish native enforcement.

`structured:CreateJSON` is an explicit setup operation: map its typed `object` to the native
Create JSON data structure and feed the serialized output to WebhookRespond. The local
semantic evaluator uses built-in `JSON.stringify`; it never concatenates JSON text. Every
mapped response field is regression tested with quotes, slashes, newlines, Unicode and
control characters. Provider field mappings, including the independent creation process
pair, remain unverified and must fail closed until evidenced.

For **each** scenario configure maximum one concurrent execution, maximum ten starts per
minute and no automatic Grow-action retry. `nativeSetup.executionLimits` records required
values, not invented Make API parameters. Verify plan-specific native availability and
actual enforcement, including excess handling before Grow. If native controls cannot enforce
these requirements, activation stays blocked until equivalent ingress controls are proven.
Filters alone do not prevent unauthenticated webhook executions from consuming credits.

The application callback applies a synchronous per-process limiter before params, Payload,
body parsing, DB or provider work: 60 requests per trusted client per 60-second fixed window,
300 globally and at most 300 client keys, cleared each window. It uses the existing last
trusted appended forwarded address; missing/invalid addresses share one fallback bucket.
The ingress proxy must append the real peer; arbitrary client forwarding must never replace
it. No secret URL becomes a key. Excess requests return 429 with Retry-After seconds and
no receipt mutation. Initial delivery plus up to five redeliveries fit a client budget;
shared-NAT bursts can still be throttled and must respect Retry-After. This is a bounded
local protection, not a distributed quota or guarantee against sustained denial of service.
It remains active with creation/main flags off, and admitted outstanding callbacks retain
the existing transaction/approval behavior. Process restart resets budgets; multi-instance
or hosted edge enforcement and native execution limits remain activation verification gates.
