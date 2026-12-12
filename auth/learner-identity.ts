export type Identity = { sub: string; email?: unknown; email_verified?: unknown }
type Learner = { id: number; role: string; disabled: boolean; google_subject: string | null }
type Identities = {
  bySubject(sub: string): Promise<Learner | undefined>
  byEmail(email: string): Promise<Learner[]>
  create?(email: string): Promise<number>
  bind(id: number, sub: string): Promise<void>
}

type Resolution = { id: number } | { reason: 'unverified' | 'unknown_email' | 'inactive_or_admin' | 'already_bound' }

export async function resolveLearnerIdentity(identity: Identity, records: Identities, registrationOpen = false): Promise<Resolution> {
  if (typeof identity.sub !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(identity.sub)) return { reason: 'unverified' }
  if (identity.email_verified !== true) return { reason: 'unverified' }
  const existing = await records.bySubject(identity.sub)
  if (existing) {
    return existing.role === 'learner' && !existing.disabled
      ? { id: existing.id } : { reason: 'inactive_or_admin' }
  }
  const email = typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : ''
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { reason: 'unknown_email' }
  const matches = await records.byEmail(email)
  if (matches.length === 0 && registrationOpen && records.create) {
    const id = await records.create(email)
    await records.bind(id, identity.sub)
    return { id }
  }
  if (matches.length !== 1) return { reason: 'unknown_email' }
  const learner = matches[0]
  if (learner.role !== 'learner' || learner.disabled) return { reason: 'inactive_or_admin' }
  if (learner.google_subject !== null) return { reason: 'already_bound' }
  await records.bind(learner.id, identity.sub)
  return { id: learner.id }
}
