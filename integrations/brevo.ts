import { normalizePhone } from '../students/phone.ts'
import type { BrevoConfig, EventType } from './config.ts'

export type Contact = {email: string; name: string; phone: string | null; courses: string; progress: number; consent: boolean}
const milestones: Record<EventType, string> = {
  lesson_completed: 'LESSON_COMPLETED',
  course_completed: 'COURSE_COMPLETED',
  survey_before_submitted: 'SURVEY_BEFORE_SUBMITTED',
  survey_after_submitted: 'SURVEY_AFTER_SUBMITTED',
}

export function contactLists(config: BrevoConfig, event: EventType, consent: boolean) {
  const lists = config.lists[event]
  if (!lists) return []
  return consent ? [...lists.operational, ...lists.marketing] : lists.operational
}

export function retryAfterSeconds(value: string | null, now = Date.now()) {
  if (!value) return undefined
  const header = value.trim()
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - now) / 1000)
  return Number.isSafeInteger(seconds) && seconds <= 2_147_483_647 ? Math.max(0, seconds) : undefined
}

type DeliveryError = {code: string; permanent: boolean; retryAfter?: number}

export async function deliverBrevo(config: BrevoConfig, event: EventType, contact: Contact, send: typeof fetch = fetch): Promise<DeliveryError | null> {
  const phone = normalizePhone(contact.phone)
  const attributes = {
    FIRSTNAME: contact.name, COURSES: contact.courses.slice(0, 255),
    ...(phone ? {PHONE: phone} : {}),
    COURSE_PROGRESS: contact.progress, [milestones[event]]: true,
  }
  const lists = contactLists(config, event, contact.consent)
  try {
    const response = await send('https://api.brevo.com/v3/contacts', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: {'content-type': 'application/json', 'api-key': config.apiKey},
      body: JSON.stringify({email: contact.email, attributes, updateEnabled: true, ...(lists.length ? {listIds: lists} : {})}),
    })
    await response.body?.cancel().catch(() => {})
    if (response.ok) return null
    const status = response.status
    return {code: `brevo_http_${status}`, permanent: status !== 429 && (status < 500 || status > 599),
      ...(status === 429 ? {retryAfter: retryAfterSeconds(response.headers.get('retry-after'))} : {})}
  } catch {
    return {code: 'brevo_unavailable', permanent: false}
  }
}
