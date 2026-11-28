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

export async function deliverBrevo(config: BrevoConfig, event: EventType, contact: Contact, send: typeof fetch = fetch) {
  const attributes = {
    FIRSTNAME: contact.name, PHONE: contact.phone ?? '', COURSES: contact.courses.slice(0, 255),
    COURSE_PROGRESS: contact.progress, [milestones[event]]: true,
  }
  try {
    const response = await send('https://api.brevo.com/v3/contacts', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: {'content-type': 'application/json', 'api-key': config.apiKey},
      body: JSON.stringify({email: contact.email, attributes, updateEnabled: true, listIds: contactLists(config, event, contact.consent)}),
    })
    await response.body?.cancel().catch(() => {})
    return response.ok ? null : `brevo_http_${response.status}`
  } catch {
    return 'brevo_unavailable'
  }
}
