import { normalizeEmailAddress } from './normalize-address.ts'

export const deliveryRanks = {delivered: 1, unsubscribed: 2, soft_bounce: 3, blocked: 4, hard_bounce: 5, invalid_email: 5, spam: 6} as const
export type DeliveryStatus = keyof typeof deliveryRanks
export type BrevoEvent = {
  status: DeliveryStatus | null
  email: string | null
  messageId: string | null
  tags: string[]
  at: Date
  hasValidTimestamp: boolean
}

export function normalizeMessageId(value: string) {
  return value.replace(/^[<>\s]+|[<>\s]+$/g, '')
}

export function deliveryStatus(value: string): DeliveryStatus | null {
  const key = value.trim().toLowerCase()
  const aliases: Record<string, DeliveryStatus> = {hardbounce: 'hard_bounce', softbounce: 'soft_bounce', invalid: 'invalid_email', invalidemail: 'invalid_email'}
  const normalized = Object.hasOwn(aliases, key) ? aliases[key] : key
  return Object.hasOwn(deliveryRanks, normalized) ? normalized as DeliveryStatus : null
}

export function shouldApplyDelivery(current: DeliveryStatus | null, currentAt: Date | null, next: DeliveryStatus, at: Date | null) {
  return !current || deliveryRanks[next] > deliveryRanks[current] ||
    (at !== null && deliveryRanks[next] === deliveryRanks[current] && (!currentAt || at > currentAt))
}

function eventTime(row: Record<string, unknown>, now: Date) {
  // Choose by presence before parsing/bounds checks; retries must never select a lower field.
  const key = ['ts_event', 'ts_epoch', 'date', 'ts'].find(key =>
    row[key] !== undefined && row[key] !== null && row[key] !== '')
  if (key) {
    const value = row[key]
    const numeric = typeof value === 'number' || (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value))
    const number = numeric ? Number(value) : NaN
    const at = numeric ? new Date(number < 1e12 ? number * 1000 : number) : new Date(String(value))
    if (Number.isFinite(at.getTime()) && at.getTime() >= Date.UTC(2020, 0, 1) &&
      at.getTime() <= now.getTime() + 86_400_000) return {at, hasValidTimestamp: true}
  }
  return {at: now, hasValidTimestamp: false}
}

// Validate known provider fields, then discard unused text (including subject/reason/IP).
function parseEvent(value: unknown, now: Date): BrevoEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const strings: Record<string, number> = {event: 100, email: 320, 'message-id': 1000, date: 100, tag: 200, reason: 2000, subject: 2000, sending_ip: 100}
  for (const [key, limit] of Object.entries(strings)) {
    if (row[key] !== undefined && (typeof row[key] !== 'string' || (row[key] as string).length > limit)) return null
  }
  for (const key of ['id', 'ts', 'ts_event', 'ts_epoch']) {
    const field = row[key]
    if (field !== undefined && !((typeof field === 'number' && Number.isFinite(field)) || (typeof field === 'string' && field.length <= 100))) return null
  }
  if (typeof row.event !== 'string' || !row.event.trim()) return null
  if (row.tags !== undefined && (!Array.isArray(row.tags) || row.tags.length > 100 || row.tags.some(tag => typeof tag !== 'string' || tag.length > 200))) return null
  return {
    status: deliveryStatus(row.event),
    email: typeof row.email === 'string' ? normalizeEmailAddress(row.email) : null,
    messageId: typeof row['message-id'] === 'string' ? normalizeMessageId(row['message-id']) || null : null,
    tags: [...(row.tags as string[] | undefined ?? []), ...(typeof row.tag === 'string' ? [row.tag] : [])],
    ...eventTime(row, now),
  }
}

export function parseBrevoEvents(body: Uint8Array, now = new Date()): BrevoEvent[] | null {
  try {
    const decoded: unknown = JSON.parse(Buffer.from(body).toString('utf8'))
    const values = Array.isArray(decoded) ? decoded : [decoded]
    if (!values.length || values.length > 100) return null
    const events = values.map(value => parseEvent(value, now))
    return events.every((event): event is BrevoEvent => event !== null) ? events : null
  } catch {
    return null
  }
}
