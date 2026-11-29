import type {Pool} from '../database/transaction.ts'

export const marketingOptInVersion = 'v1'
export const marketingOptInWording =
  'כן, אני רוצה לקבל מיילים על קורסים ומפגשים חדשים של אהרון כהן (כולל דיוור שיווקי). אפשר להסיר בכל רגע.'

/** Ready for later. Do not use on the live consent page or store this today. */
export const marketingOptInVersionS8 = 's8'
export const marketingOptInWordingS8 =
  'כן, אני רוצה לקבל מיילים על הקורס הזה ועל קורסים נוספים ומפגשים חדשים של אהרון כהן (כולל דיוור שיווקי). אפשר להסיר בכל רגע.'

/** Config only. Not wired to any sender or send path. */
export const marketingSenderName = 'המרחב הדיגיטלי'

export function normalizeMarketingEmail(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function normalizeMarketingEmails(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.map(normalizeMarketingEmail).filter(Boolean))]
}

export type MarketingOptInRecord = {email: string; optedIn: boolean}

export type MarketingConsentRow = {
  email: string | null | undefined
  marketingOptIn: boolean
  createdAt: string | Date
  id: number | string
}

function createdAtMs(value: string | Date): number {
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : Number.NaN
}

function rowId(value: number | string): bigint | null {
  try {
    return BigInt(value)
  } catch {
    return null
  }
}

/**
 * Pure latest-record picker: latest consent per normalized email across all courses,
 * ordered by createdAt DESC, id DESC. A tick counts only when it is the latest record
 * for that email and the normalized email is not unsubscribed.
 */
export function pickLatestMarketingOptInByEmail(
  rows: readonly MarketingConsentRow[],
  unsubscribedNormalizedEmails: Iterable<string> = [],
): Map<string, MarketingOptInRecord> {
  const unsubscribed = new Set([...unsubscribedNormalizedEmails].map(normalizeMarketingEmail).filter(Boolean))
  const latest = new Map<string, MarketingConsentRow & {normalized: string; ms: number; rowIdValue: bigint | null}>()
  for (const row of rows) {
    const normalized = normalizeMarketingEmail(row.email)
    if (!normalized) continue
    const candidate = { ...row, normalized, ms: createdAtMs(row.createdAt), rowIdValue: rowId(row.id) }
    const current = latest.get(normalized)
    if (!current) {
      latest.set(normalized, candidate)
      continue
    }
    const candidateValid = Number.isFinite(candidate.ms)
    const currentValid = Number.isFinite(current.ms)
    const newer =
      candidateValid && currentValid
        ? candidate.ms > current.ms ||
          (candidate.ms === current.ms &&
            candidate.rowIdValue != null &&
            current.rowIdValue != null &&
            candidate.rowIdValue > current.rowIdValue)
        : candidateValid && !currentValid
    if (newer) latest.set(normalized, candidate)
  }
  const index = new Map<string, MarketingOptInRecord>()
  for (const [normalized, row] of latest) {
    const email = typeof row.email === 'string' ? row.email.trim() : normalized
    index.set(normalized, { email: email || normalized, optedIn: row.marketingOptIn === true && !unsubscribed.has(normalized) })
  }
  return index
}

type LatestConsentDbRow = {
  email: string | null
  marketing_opt_in: boolean
  created_at: Date | string
  id: number | string
}

/**
 * Latest marketing opt-in per normalized email across all courses. A later unticked/opt-out
 * record cancels an older tick. Any enrollment unsubscribe for a user with that normalized email wins.
 */
export async function latestMarketingOptInByEmail(
  pool: Pick<Pool, 'query'>,
  emails: readonly (string | null | undefined)[],
): Promise<Map<string, MarketingOptInRecord>> {
  const normalized = normalizeMarketingEmails(emails)
  if (!normalized.length) return new Map()
  const [consents, unsubscribed] = await Promise.all([
    pool.query<LatestConsentDbRow>(
      `SELECT DISTINCT ON (lower(btrim(email)))
         email, marketing_opt_in, created_at, id
       FROM course_consents
       WHERE lower(btrim(email)) = ANY($1::text[])
       ORDER BY lower(btrim(email)), created_at DESC, id DESC`,
      [normalized],
    ),
    pool.query<{ email: string | null }>(
      `SELECT DISTINCT lower(btrim(u.email)) AS email
       FROM users u
       JOIN enrollments e ON e.user_id = u.id
       WHERE lower(btrim(u.email)) = ANY($1::text[])
         AND e.emails_unsubscribed_at IS NOT NULL`,
      [normalized],
    ),
  ])
  const unsubscribedEmails = unsubscribed.rows.map((row) => row.email ?? '')
  const index = pickLatestMarketingOptInByEmail(
    consents.rows.map((row) => ({
      email: row.email,
      marketingOptIn: row.marketing_opt_in === true,
      createdAt: row.created_at,
      id: row.id,
    })),
    unsubscribedEmails,
  )
  for (const email of unsubscribedEmails) {
    const normalizedEmail = normalizeMarketingEmail(email)
    if (normalizedEmail && !index.has(normalizedEmail)) index.set(normalizedEmail, {email: normalizedEmail, optedIn: false})
  }
  return index
}
