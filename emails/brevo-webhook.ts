import { inTransaction, type Pool } from '../database/transaction.ts'
import { readWebhookBody } from '../integrations/webhook-body.ts'
import { opsLog, requestId } from '../ops/log.ts'
import { deliveryRanks, parseBrevoEvents, type BrevoEvent } from './brevo-events.ts'
import { matchesBrevoWebhookToken, readBrevoWebhookConfig, type WebhookEnvironment } from './brevo-webhook-config.ts'
import { lockSuppressionAddressSql, normalizeEmailAddress } from './normalize-address.ts'
import { addSystemSuppression } from './suppression.ts'

type Match = {id: number; email: string}
const rankSql = `CASE delivery_status ${Object.entries(deliveryRanks).map(([key, rank]) => `WHEN '${key}' THEN ${rank}`).join(' ')} ELSE 0 END`
const resolveSql = `($2::enum_email_sends_delivery_status = 'delivered' AND (status = 'unknown' OR (delivery_uncertain = true AND status = 'dead')))`

async function matchBrevoSend(db: Pick<Pool, 'query'>, event: BrevoEvent): Promise<Match | null> {
  let matches: Match[] = []
  if (event.messageId) {
    const result = await db.query<Match>(
      `SELECT s.id, u.email FROM email_sends s JOIN users u ON u.id=s.user_id
       WHERE s.provider_message_id=$1::text OR btrim(s.provider_message_id, E'<> \\t\\n\\r\\f\\013')=$1::text LIMIT 2`,
      [event.messageId],
    )
    matches = result.rows
  }
  if (!matches.length && event.email && event.tags.length) {
    const result = await db.query<Match>(
      `SELECT s.id, u.email FROM email_sends s JOIN users u ON u.id=s.user_id
       JOIN course_emails t ON t.id=s.course_email_id
       WHERE s.provider_message_id IS NULL AND normalize_email_address(u.email)=$1::text
       AND ('course-' || s.course_id::text)=ANY($2::text[]) AND t.key=ANY($2::text[]) LIMIT 2`,
      [event.email, event.tags],
    )
    matches = result.rows
  }
  return matches.length === 1 ? matches[0] : null
}

export async function applyBrevoEvent(db: Pool, event: BrevoEvent) {
  const status = event.status
  if (!status) return 'ignored'
  return inTransaction(db, async connection => {
    const initialMatch = await matchBrevoSend(connection, event)
    if (!initialMatch) return 'unmatched'
    const address = normalizeEmailAddress(initialMatch.email)
    // Match the sender's lock order: address first, then the send row. Re-acquiring
    // this transaction lock in addSystemSuppression is harmless.
    await connection.query(lockSuppressionAddressSql, [address])
    // A worker may have assigned a provider id while this transaction waited.
    const match = await matchBrevoSend(connection, event)
    if (!match || match.id !== initialMatch.id || normalizeEmailAddress(match.email) !== address) return 'unmatched'
    // One ranked UPDATE: concurrent/out-of-order receipts cannot downgrade the stored result.
    await connection.query(
      `UPDATE email_sends SET delivery_status=$2::enum_email_sends_delivery_status, delivery_event_at=$3::timestamptz,
       status=CASE WHEN ${resolveSql} THEN 'sent' ELSE status END,
       sent_at=CASE WHEN ${resolveSql} THEN COALESCE(sent_at,$3::timestamptz,now()) ELSE sent_at END,
       delivery_uncertain=CASE WHEN ${resolveSql} THEN false ELSE delivery_uncertain END,
       last_error=CASE WHEN ${resolveSql} THEN 'confirmed_by_delivery_event' ELSE last_error END,
       resolved_at=CASE WHEN ${resolveSql} THEN now() ELSE resolved_at END,
       resolved_by_id=CASE WHEN ${resolveSql} THEN NULL ELSE resolved_by_id END,
       updated_at=now()
       WHERE id=$1::integer AND (${rankSql} < $4::integer OR ($3::timestamptz IS NOT NULL AND ${rankSql} = $4::integer AND (delivery_event_at IS NULL OR delivery_event_at < $3::timestamptz)))`,
      [match.id, status, event.hasValidTimestamp ? event.at : null, deliveryRanks[status]],
    )
    const reason = status === 'hard_bounce' ? 'hard_bounce' : status === 'invalid_email' ? 'invalid' : status === 'spam' ? 'complaint' : null
    if (reason) {
      // A receipt-time fallback cannot establish whether an admin cleared this event.
      if (!event.hasValidTimestamp) return 'ignored'
      if (!event.email || event.email !== normalizeEmailAddress(match.email)) return 'email_mismatch'
      await addSystemSuppression(connection, {email: match.email, reason, event: status, at: event.at})
    }
    return 'applied'
  })
}

const reply = (code: number, status: string) => Response.json({status}, {status: code, headers: {'Cache-Control': 'no-store'}})

// DB creation and body reads are deliberately lazy so disabled/invalid tokens never reach them.
export async function handleBrevoWebhook(request: Request, token: string, dependencies: {
  getDb: () => Promise<Pool>
  env?: WebhookEnvironment
  readBody?: typeof readWebhookBody
}) {
  const id = requestId(request.headers)
  const config = readBrevoWebhookConfig(dependencies.env)
  const tokenMatches = matchesBrevoWebhookToken(token, config.enabled ? config.token : '')
  if (!config.enabled || !tokenMatches) {
    opsLog('brevo_webhook_not_found', id, 404)
    return reply(404, 'not_found')
  }
  try {
    const {body, oversized} = await (dependencies.readBody ?? readWebhookBody)(request)
    if (oversized) return reply(413, 'too_large')
    const events = parseBrevoEvents(body)
    if (!events) return reply(400, 'bad_request')
    const db = events.some(event => event.status) ? await dependencies.getDb() : null
    let applied = false
    for (const event of events) {
      const result = db ? await applyBrevoEvent(db, event) : 'ignored'
      if (result === 'applied' || result === 'email_mismatch') applied = true
    }
    opsLog(applied ? 'brevo_webhook_applied' : 'brevo_webhook_ignored', id, 200)
    return reply(200, applied ? 'ok' : 'ignored')
  } catch {
    opsLog('brevo_webhook_unavailable', id, 503)
    return reply(503, 'unavailable')
  }
}
