import { readGrowConfig } from '../grow/config.ts'
export const eventTypes = ['lesson_completed', 'course_completed', 'survey_before_submitted', 'survey_after_submitted'] as const
export type EventType = typeof eventTypes[number]
type Environment = Readonly<Record<string, string | undefined>>
type Lists = {operational: number[]; marketing: number[]}
export type BrevoConfig = {apiKey: string; lists: Partial<Record<EventType, Lists>>}

function readLists(raw: string | undefined): BrevoConfig['lists'] {
  if (!raw) return {}
  const invalid = () => new Error('BREVO_EVENT_LISTS must map event types to operational and marketing list ID arrays')
  let config: unknown
  try { config = JSON.parse(raw) } catch { throw invalid() }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw invalid()
  const result: BrevoConfig['lists'] = {}
  const classification = new Map<number, string>()
  for (const [event, groups] of Object.entries(config)) {
    if (!eventTypes.includes(event as EventType) || !groups || typeof groups !== 'object' || Array.isArray(groups)) throw invalid()
    const lists: Lists = {operational: [], marketing: []}
    for (const [group, ids] of Object.entries(groups)) {
      if ((group !== 'operational' && group !== 'marketing') || !Array.isArray(ids)) throw invalid()
      for (const id of ids) {
        if (!Number.isSafeInteger(id) || id < 1) throw invalid()
        if (classification.has(id) && classification.get(id) !== group) throw invalid()
        classification.set(id, group)
      }
      lists[group] = [...new Set(ids)]
    }
    result[event as EventType] = lists
  }
  return result
}

export function readIntegrations(env: Environment = process.env) {
  readGrowConfig(env)
  const webhookSecret = env.WEBHOOK_SECRET || undefined
  const flag = env.BREVO_SYNC_ENABLED || undefined
  const apiKey = env.BREVO_API_KEY || undefined
  if (webhookSecret && (webhookSecret.length < 32 || webhookSecret.trim() !== webhookSecret)) {
    throw new Error('WEBHOOK_SECRET must be at least 32 characters with no surrounding whitespace')
  }
  if (flag && flag !== 'true' && flag !== 'false') throw new Error('BREVO_SYNC_ENABLED must be true or false')
  if (apiKey && !/^\S+$/.test(apiKey)) throw new Error('BREVO_API_KEY must not contain whitespace')
  if (flag === 'true' && !apiKey) throw new Error('BREVO_API_KEY is required with BREVO_SYNC_ENABLED=true')
  const lists = readLists(env.BREVO_EVENT_LISTS)
  const brevo: BrevoConfig | undefined = flag === 'true' && apiKey ? {apiKey, lists} : undefined
  return {webhookSecret, brevo}
}
