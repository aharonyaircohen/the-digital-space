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

/**
 * True only when this course has a ticked consent bound to the one account email
 * being enrolled. Payer or other addresses never count.
 */
export async function hasMarketingOptIn(
  pool: Pick<Pool, 'query'>,
  courseId: number,
  email: string | null | undefined,
): Promise<boolean> {
  const normalized = normalizeMarketingEmail(email)
  if (!normalized) return false
  const {rows} = await pool.query<{ok: boolean}>(
    `SELECT EXISTS(
       SELECT 1 FROM course_consents
       WHERE course_id = $1 AND marketing_opt_in IS TRUE
         AND lower(btrim(email)) = $2
     ) AS ok`,
    [courseId, normalized],
  )
  return rows[0]?.ok === true
}

export type MarketingOptInRecord = {email: string; optedIn: boolean}

/** Batched evidence lookup: course|normalized email -> the consent row's address and flag. */
export async function marketingOptInByCourseEmail(
  pool: Pick<Pool, 'query'>,
  courseIds: number[],
  emails: readonly (string | null | undefined)[],
): Promise<Map<string, MarketingOptInRecord>> {
  const index = new Map<string, MarketingOptInRecord>()
  const normalized = normalizeMarketingEmails(emails)
  if (!courseIds.length || !normalized.length) return index
  const {rows} = await pool.query<{course_id: number; email: string | null; marketing_opt_in: boolean}>(
    `SELECT course_id, email, marketing_opt_in
     FROM course_consents
     WHERE course_id = ANY($1::int[])
       AND lower(btrim(email)) = ANY($2::text[])`,
    [courseIds, normalized],
  )
  for (const row of rows) {
    const keyEmail = normalizeMarketingEmail(row.email)
    if (!keyEmail) continue
    const key = `${row.course_id}|${keyEmail}`
    const record = {email: typeof row.email === 'string' ? row.email.trim() : keyEmail, optedIn: row.marketing_opt_in === true}
    const current = index.get(key)
    if (!current) index.set(key, record)
    else if (record.optedIn && !current.optedIn) index.set(key, record)
  }
  return index
}
