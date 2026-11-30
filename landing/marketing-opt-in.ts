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

type MarketingStatusDbRow = {
  normalized_email: string
  address: string
  opted_in: boolean
}

/**
 * Shared CTE body for the latest marketing status. Assumes a preceding
 * `requested(normalized)` CTE is in scope, and exposes `marketing_status` with
 * `normalized_email`, `address` and `opted_in`. A later unticked/opt-out record cancels
 * an older tick; any enrollment unsubscribe for that normalized email still wins.
 */
export const latestMarketingOptInCtes = `
      latest_consent AS (
        SELECT DISTINCT ON (lower(btrim(c.email)))
          lower(btrim(c.email)) AS normalized,
          btrim(c.email) AS address,
          c.marketing_opt_in IS TRUE AS ticked
        FROM course_consents c
        WHERE lower(btrim(c.email)) IN (SELECT normalized FROM requested)
        ORDER BY lower(btrim(c.email)), c.created_at DESC, c.id DESC
      ),
      unsubscribed AS (
        SELECT DISTINCT lower(btrim(u.email)) AS normalized
        FROM users u
        JOIN enrollments e ON e.user_id = u.id
        WHERE lower(btrim(u.email)) IN (SELECT normalized FROM requested)
          AND e.emails_unsubscribed_at IS NOT NULL
      ),
      marketing_status AS (
        SELECT COALESCE(c.normalized, u.normalized) AS normalized_email,
               COALESCE(c.address, u.normalized) AS address,
               (COALESCE(c.ticked, false) AND u.normalized IS NULL) AS opted_in
        FROM latest_consent c
        FULL JOIN unsubscribed u ON u.normalized = c.normalized
      )`

/**
 * Latest marketing opt-in per normalized email across all courses, computed in one SQL
 * statement so consent and unsubscribe are read from the same snapshot. A later unticked/opt-out
 * record cancels an older tick. Any enrollment unsubscribe for a user with that normalized email wins.
 */
export async function latestMarketingOptInByEmail(
  pool: Pick<Pool, 'query'>,
  emails: readonly (string | null | undefined)[],
): Promise<Map<string, MarketingOptInRecord>> {
  const normalized = normalizeMarketingEmails(emails)
  if (!normalized.length) return new Map()
  const {rows} = await pool.query<MarketingStatusDbRow>(
    `WITH requested AS (
       SELECT DISTINCT lower(btrim(email)) AS normalized
       FROM unnest($1::text[]) AS raw(email)
       WHERE btrim(email) <> ''
     ),${latestMarketingOptInCtes}
     SELECT normalized_email, address, opted_in
     FROM marketing_status`,
    [normalized],
  )
  const index = new Map<string, MarketingOptInRecord>()
  for (const row of rows) {
    index.set(row.normalized_email, {
      email: row.address || row.normalized_email,
      optedIn: row.opted_in === true,
    })
  }
  return index
}
