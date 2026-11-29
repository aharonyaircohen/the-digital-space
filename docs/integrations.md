# Enrollment webhook and Brevo delivery

## Inbound enrollment

Set a different `WEBHOOK_SECRET` per deployment with at least 32 characters. Generate one with `openssl rand -hex 32` and store it in the web service and the sender’s secret stores. While unset, `POST /api/webhooks/enroll` returns 404. For rotation, schedule a coordinated switch of both parties. Requests signed with the old secret receive 401 after the change. A sender can re-sign with a fresh timestamp and retain the event ID when retrying.

Send JSON with an `externalEventId` unique within its provider, `provider`, `email`, `name`, and either integer `courseId` or `courseSlug`. Optional fields are `phone`, `marketingConsent` (JSON boolean), `source` (one of `manual`, `csv_import`, `smoove_import`, `payment_webhook`, `other`), and `externalIds` (`smooveId`, `brevoId`, `paymentCustomerId`). Omitting consent preserves existing consent. The `payment` and `smoove` providers default to their matching source. Other providers can set `source` explicitly. The course needs to exist and can be unpublished. Learners gain access when the course is published.

Set `X-Webhook-Timestamp` to Unix seconds and `X-Webhook-Signature` to `sha256=<hex>` of HMAC-SHA256 over the timestamp, a literal dot, and the exact request bytes. The server accepts a five-minute clock difference in either direction. Example using a disposable test course and learner, with `WEBHOOK_SECRET` already exported:

```sh
body='{"provider":"payment","externalEventId":"payment-test-001","email":"learner@example.invalid","name":"Test learner","courseSlug":"example-course","source":"payment_webhook"}'
timestamp=$(date +%s)
signature=$(printf '%s' "$body" | TIMESTAMP="$timestamp" node --input-type=module -e '
  import {createHmac} from "node:crypto";
  const mac = createHmac("sha256", process.env.WEBHOOK_SECRET).update(process.env.TIMESTAMP + ".");
  for await (const chunk of process.stdin) mac.update(chunk);
  process.stdout.write(mac.digest("hex"));
')
curl --fail-with-body "$SERVER_URL/api/webhooks/enroll" \
  -H 'Content-Type: application/json' \
  -H "X-Webhook-Timestamp: $timestamp" \
  -H "X-Webhook-Signature: sha256=$signature" --data-binary "$body"
```

A successful enrollment and any duplicate return 200. Invalid enrollment data and unknown courses are stored as failed and return 422 on the initial request. Invalid signatures return 401 and a fixed log message with no sender data. A 503 means processing was unavailable. If the inbox insert committed, replaying the same provider and event ID resumes its pending row using the original stored payload. The admin can also retry a pending or failed row.

Inbox payloads may contain names, email addresses, phone numbers, and external identifiers. Restrict access to active admins. A recommended starting point is to purge raw payloads 30 days after processing or resolving a failure, subject to your applicable retention obligations. Keep the provider and event ID as deduplication records for your provider's replay horizon. Review unresolved rows before purging because a retry needs the original payload.

## Outbox

Apply the Payload migration on the web service before enabling the Render cron. Deploy the cron manually after the web migration succeeds. It runs every five minutes, or run `npm run outbox:work` once. Each pass processes up to ten due rows. The worker claims events with PostgreSQL row locks and skips rows held by another worker. Network errors, 5xx responses, and HTTP 429 back off from 60 seconds up to one hour and go dead after eight attempts. A valid HTTP 429 Retry-After can extend the exponential delay up to the same one-hour cap. Other HTTP failures go dead on the first attempt. Active admins can requeue failed or dead rows, or rows skipped while Brevo was unconfigured.

Set `BREVO_SYNC_ENABLED=true` and `BREVO_API_KEY` on the cron only once the Brevo contact attributes and lists are ready. A disabled or unset flag makes the worker mark rows `skipped_not_configured` locally. Enabling sync without an API key fails startup. Once configured, the admin can requeue all skipped rows from the outbox list. Manage list IDs with `BREVO_EVENT_LISTS` as JSON, for example:

```json
{"course_completed":{"operational":[10],"marketing":[20]},"survey_after_submitted":{"marketing":[30]}}
```

Use separate operational and marketing lists. The same list cannot appear in both groups. Marketing list additions require current consent. Existing contacts already on a marketing list are subject to the separate unsubscribe/consent workflow in Brevo. The worker upserts by email and sends `FIRSTNAME`, `PHONE`, `COURSES`, `COURSE_PROGRESS`, and the applicable Boolean milestone (`LESSON_COMPLETED`, `COURSE_COMPLETED`, `SURVEY_BEFORE_SUBMITTED`, or `SURVEY_AFTER_SUBMITTED`). Provision matching text, numeric, and Boolean contact attributes. The worker only includes PHONE in E.164 format and omits listIds when there are no eligible lists. Survey answers and credentials stay out of logs and delivery errors.

Concurrent workers do not send the same claimed row. If Brevo accepts an upsert and the worker loses the response or database commit, the retry can repeat that upsert. List membership and Boolean milestone updates are idempotent. Configure Brevo automations to trigger on first list entry or first milestone transition.

## Grow payments

1. Apply the production migration with Grow disabled. On the `tdspace` web service and `tdspace-outbox` cron, set `GROW_ENABLED=true` when ready. The integration defaults to off. Set `GROW_API_BASE` to the official sandbox URL for sandbox credentials. The production default is `https://secure.meshulam.co.il/api/light/server/1.0`. Configure both `GROW_PAGE_CODE` and `GROW_USER_ID` on both services to queue and deliver modern payment approvals. Leaving the pair absent still records payments and enrolls eligible learners. Legacy notifications have no approval tokens. Deploy the web service and its migrations before deploying the cron manually.
2. Open the course in Payload. Under **חיבור Grow**, create a webhook URL and copy it immediately. Treat the URL as a password. Store it in a secrets vault and the Grow dashboard only. Never paste it into tickets or logs. Rotate the course URL if exposed and immediately replace it in Grow. Old URLs stop working on rotation. Set the expected amount and optional payment-page ID on the course. The URL selects the course. Provider fields cannot override it.
3. In Grow Payment Links, edit the matching page. Under **עמוד תודה**, set **קישור לעדכון מערכות מידע (שרת)** to the generated URL. Set **קישור לעמוד תודה באתר שלך** to `https://<production-host>/purchase/thanks` without payment details in the URL. Require the payment email. Add an optional **כתובת Gmail לכניסה** field whose key is `gmail` if the dashboard supports custom keys. The enrollment uses a valid Gmail-field value first and otherwise falls back to the payment email.
4. Verify with synthetic sandbox data first. Before launch, the owner can make an authorized ₪1 pilot purchase and cancel it the same day in Grow. Use a pilot course priced accordingly. Check **תשלומים**, the enrollment, and Google sign-in. After canceling in Grow, mark the payment refunded in Payload and choose whether to keep access. Keep access is the default. Revocation keeps progress, and a later successful purchase or manual enrollment restores access.
5. Review rows flagged for underpayment, a mismatched page, missing email or disabled learners. A disabled learner receives an enrollment while their login stays disabled. Use the existing learner toggle if appropriate. You can correct an unbound learner’s login email and rerun payment processing. Grow payments do not opt anyone into marketing.

Keep the Grow inbox receipt for up to 30 days, then clear its `payload` under your retention procedure. Keep the provider/event ID and status to detect late duplicates. Resolve open reviews first. The payment row is the business record. Its restricted approval data is present only for configured acknowledgments. Limit access to it and remove it after the acknowledgment/retry window under your retention policy. URL tokens are the v1 authentication mechanism. [Grow callbacks](https://developers.grow.business/reference/payment-request-callback) · [ApproveTransaction](https://developers.grow.business/reference/approve-transaction)
