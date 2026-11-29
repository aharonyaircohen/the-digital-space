# MVP-12: Grow payment → learner + enrollment (spec for Codex)

Base: main 9a522c4. Docs: https://developers.grow.business (grow-il.readme.io redirects here).

## Grow facts this spec relies on
- Dashboard-built pages: Payment Links → page → ⋮ → edit → tab "עמוד תודה" → field "קישור לעדכון מערכות מידע (שרת)" = server notify URL, per page. (grow.business/grow-to-rav-messer, studix.co.il/blog/hibur-grow-studix). Account-level/other webhooks: ask support (developers.grow.business/docs/webhooks).
- No signature/HMAC in any documented payload. Auth must come from a secret in the URL + optional API look-back (getPaymentLinkInfo / getTransactionInfo).
- notifyUrl: "Do not include special characters" → secret goes in a path segment, hex only, no query string.
- Payload shapes (docs/webhooks): (a) new Payment Links: {err,status,data:{status:"שולם",statusCode:"2",sum,fullName,payerEmail,payerPhone,transactionId,transactionToken,asmachta,paymentLinkProcessId,paymentLinkProcessToken,processId,processToken,productData[],dynamicFields[],paymentsNum,allPaymentsNum,paymentType,transactionTypeId,...}}; (b) legacy pages: flat {webhookKey,transactionCode,paymentSum,fullName,payerEmail,payerPhone,asmachta,paymentSource,purchasePageKey,purchasePageTitle,purchaseCustomField,...}. API callbacks may be form-encoded, not JSON (reference/server-to-server-callback).
- Retries: Grow resends if not acknowledged (≈10/20/30 min; up to 5 extra). ApproveTransaction is the ack; payment is processed even without it. Must return HTTP 200.
- No refund/cancel webhook exists. Refunds happen in Grow back office or refundTransaction API.

## 1. Route
`POST /api/webhooks/grow/[token]`. The token is per course and is both the auth and the course mapping.
- Unknown/invalid token, or GROW_ENABLED != 'true' → 404 `{status:'not_found'}` (constant-time compare against sha256(token) stored on the course; never store the plaintext token after it's shown).
- Body limit 64KB (reuse the reader loop from /api/webhooks/enroll). Accept `application/json`, `application/x-www-form-urlencoded`, `multipart/form-data`; parse bracketed keys (`data[payerEmail]`, `productData[0][name]`) into nested objects. Unparseable → stored as invalid (same as today) and return 200 so Grow stops retrying, but mark failed.
- 200 for every authenticated request we stored (processed / needs_review / duplicate / ignored_not_paid). 503 only when the DB is unavailable (Grow retries). Never 422 to Grow.
- Log only `grow_webhook_*` codes + requestId. No PII in logs/Sentry.
- Optional, log-only in v1: compare client IP (Render X-Forwarded-For first hop) to Grow's published list (developers.grow.business/reference/ip-address) → opsLog `grow_ip_unexpected`. Env GROW_ENFORCE_IP=true later.

## 2. Course fields (admin, Hebrew)
- `growWebhookTokenHash` (hidden). UI field "חיבור Grow" with button "צור כתובת Webhook" / "החלף כתובת" that generates 32 random bytes hex, shows the full URL once (`https://tdspace.onrender.com/api/webhooks/grow/<hex>`), and stores only sha256. Replacing invalidates the old URL at once (warn in Hebrew).
- `growPageUrl` (text, https only): "קישור לדף התשלום ב-Grow" (for reference and a future buy button).
- `growExpectedSum` (number, optional): "מחיר צפוי (₪)". If set and data.sum < expected → needs_review (no enrollment).
- `growPageId` (text, optional): "מזהה דף Grow". If set and payload's paymentLinkProcessId/purchasePageKey differs → needs_review. Payments view shows the received id with a "קבע כמזהה הדף של הקורס" action, so it can be pinned after the first real payment.

## 3. Intake + idempotency
- Reuse `webhook_inbox`: provider `grow`, external_event_id = `txn:<data.transactionId>` (new) or `code:<transactionCode>` (legacy); fall back to `invalid:<sha256(body)>`. Unique (provider, external_event_id) already exists → retries/duplicates store once.
- Stored payload = `{courseId, receivedAt, contentType, grow: <parsed body>}` (courseId comes from the token, not from the body).
- Refactor `processInbox` to dispatch by provider: existing generic path unchanged; `grow` → `processGrowPayment`. Admin retry button works for both.

## 4. New `payments` table / collection "תשלומים" (read-only to admins, written by server)
Columns: id, provider('grow'), inbox_id FK, transaction_id (unique with provider), asmachta, status_code, status_text, sum numeric(10,2), payments_num, all_payments_num, payment_type, transaction_type_id, payer_name, payer_email, payer_phone (E.164 if normalizable), login_email (the email actually used), course_id FK, user_id FK null, page_id (paymentLinkProcessId/purchasePageKey), outcome enum: `enrolled | already_enrolled | needs_review | not_paid | failed | refunded_access_kept | refunded_access_revoked`, review_reason code, approve_status enum `not_configured | queued | sent | failed`, paid_at, created_at, updated_at. transaction_token/process_token stored in a hidden column only if approveTransaction is configured (never shown to learners or logged).

## 5. processGrowPayment (one transaction, row locks as today)
1. Normalize: new format → `data.*`; legacy → flat; legacy has no status field (webhook only on success) → treat as paid if transactionCode+asmachta present. New format: paid only if `statusCode == "2"`; else outcome `not_paid`, no enrollment.
2. Login email: `dynamicFields[]` entry whose label contains "Gmail" (or key `gmail`) / legacy `purchaseCustomField.gmail`, if a valid email; else `payerEmail`. Missing/invalid → needs_review `missing_email`.
3. Checks → needs_review: sum below growExpectedSum (`sum_mismatch`), page id mismatch (`page_mismatch`), course missing (`unknown_course`).
4. `createEnrollStudent` with source `payment_webhook`, name=fullName, phone=payerPhone, externalIds.paymentCustomerId untouched, marketingConsent omitted (payment ≠ marketing consent), courseIds=[courseId], coursesVerified.
   - Never changes email, role, disabled, or Google binding of an existing user (current behaviour).
   - Email belongs to an admin → outcome failed `admin_email`.
   - Existing learner is disabled → enroll, outcome needs_review `learner_disabled` (no auto re-enable; admin decides with the existing toggle). Decision for Aharon; flag GROW_REENABLE_DISABLED=false default.
   - Course unpublished → still enroll (access on publish), as today.
5. Write payments row; mark inbox processed (needs_review/not_paid also count as processed; `failed` only for exceptions/invalid body).
6. If GROW_PAGE_CODE (and GROW_USER_ID) set → insert outbox `domain_events` type `grow_approve_transaction`, idempotency key `grow-approve:<transactionId>`; else approve_status `not_configured`.

## 6. ApproveTransaction via outbox
Worker branch for `grow_approve_transaction`: POST multipart/form-data to `${GROW_API_BASE}/approveTransaction` (sandbox https://sandbox.meshulam.co.il/api/light/server/1.0, prod https://secure.meshulam.co.il/api/light/server/1.0) with pageCode + all fields from the notification (transactionId, transactionToken, transactionTypeId, paymentType, sum, firstPaymentSum, periodicalPaymentSum, paymentsNum, allPaymentsNum, paymentDate, asmachta, description, fullName, payerPhone, payerEmail, cardSuffix, cardType, cardTypeCode, cardBrand, cardBrandCode, cardExp, processId, processToken, paymentLinkProcessId, paymentLinkProcessToken). Response `status==1` → sent; `status==0` → dead with err.id (no message text containing PII). Same backoff rules as Brevo. Not for legacy-format payloads (no tokens) → `not_configured`.
Config: GROW_ENABLED, GROW_API_BASE (must be one of the two hosts), GROW_PAGE_CODE, GROW_USER_ID (optional; fail fast if one of PAGE_CODE/USER_ID is set without the other when required), GROW_ENFORCE_IP.

## 7. Refunds (manual, v1)
No webhook exists, so the admin records it in the payments view:
- Action "סימון כהוחזר" with a choice: "בטל גישה לקורס" or "השאר גישה". Writes outcome + who/when (audit fields refunded_at, refunded_by).
- Revoke = new `enrollments.revoked_at timestamptz NULL, revoked_reason text`. All access queries add `AND e.revoked_at IS NULL` (auth/google-store.ts:63, progress/postgres.ts:30 and :54, progress/endpoints.ts:54, plus learner course lists). Progress rows are kept.
- `addEnrollments` ON CONFLICT → `DO UPDATE SET revoked_at=NULL, revoked_reason=NULL WHERE enrollments.revoked_at IS NOT NULL RETURNING course_id`, so a new payment (or a manual enroll) restores access.
- Out of scope v1: calling refundTransaction from the portal (moves money; needs API perms).

## 8. Email mismatch with Google
- Grow page: email field mandatory + optional dynamic field "כתובת Gmail לכניסה" (step 5.2 prefers it).
- New public page `/purchase/thanks` (Hebrew, RTL): "התשלום התקבל. היכנסו עם חשבון Google באותה כתובת אימייל שהזנתם בתשלום" + Google button. Used as Grow's "קישור לעמוד תודה באתר שלך". No payment data in the URL.
- Login denial for an unknown email: Hebrew message "לא מצאנו הרשמה לכתובת הזו. אם שילמת עם כתובת אחרת, פנה אלינו ונעדכן." (no account enumeration beyond today's behaviour).
- Admin: on a learner that is NOT Google-bound (google_subject IS NULL), action "שינוי כתובת כניסה" (validates uniqueness, not admin, audit). Payments view links payment → learner.

## 9. Admin view "תשלומים" (Hebrew)
List columns: מועד, קורס, שם, אימייל, סכום, אסמכתא, מצב (Hebrew outcome labels), סיבת בדיקה, אישור ל-Grow. Filters: needs_review, refunded. Row actions: "עבד מחדש" (after fixing course/email), "שייך לקורס" (for unknown/page mismatch), "קבע כמזהה הדף של הקורס", "סימון כהוחזר". Active admins only; payer data never in learner-facing APIs. Retention note added to docs/integrations.md (purge raw inbox payload after 30 days; payments row is the business record).

## 10. Tests (synthetic data only, @example.invalid, 050-0000000 style)
Unit: parser (JSON new format, form-encoded bracketed, legacy flat, garbage), status mapping, email selection (Gmail field vs payerEmail), sum/page checks, token hashing + constant-time compare, approve request builder (all fields, multipart), config fail-fast.
Postgres proofs: new learner created + enrolled; existing learner enrolled, email/role/disabled/google_subject unchanged; duplicate x6 (Grow retries) → one payments row, one enrollment, one outbox event; two concurrent identical posts → one; statusCode≠2 → not_paid, no user; missing email → needs_review; admin email → failed; disabled learner → enrolled + needs_review; unknown token → 404 and nothing stored; revoked enrollment denies course/lesson access and progress endpoints; repurchase restores; refund "keep access" leaves access; approve outbox: success, status 0 → dead, 5xx → backoff, not_configured when env missing; no PII in opsLog output. Smoke: route returns 404 while GROW_ENABLED unset. CI lint/typecheck/unit/proofs green.

## 11. Docs
docs/integrations.md section "Grow": setup per course, URL secrecy (treat as password, rotate if leaked), test purchase with 1 ₪ then same-day cancel in Grow, env vars.
