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

export function normalizeMarketingEmails(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.map(value => (typeof value === 'string' ? value.trim().toLowerCase() : '')).filter(Boolean))]
}

export async function hasMarketingOptIn(
  pool: Pick<Pool, 'query'>,
  courseId: number,
  emails: readonly (string | null | undefined)[],
): Promise<boolean> {
  const normalized = normalizeMarketingEmails(emails)
  if (!normalized.length) return false
  const {rows} = await pool.query<{ok: boolean}>(
    `SELECT EXISTS(
       SELECT 1 FROM course_consents
       WHERE course_id = $1 AND marketing_opt_in IS TRUE
         AND lower(btrim(email)) = ANY($2::text[])
     ) AS ok`,
    [courseId, normalized],
  )
  return rows[0]?.ok === true
}

/** Set marketingConsent true for matching learners. Never sets it back to false. */
export async function optInLearnersByEmail(
  pool: Pick<Pool, 'query'>,
  emails: readonly (string | null | undefined)[],
): Promise<void> {
  const normalized = normalizeMarketingEmails(emails)
  if (!normalized.length) return
  await pool.query(
    `UPDATE users SET
       marketing_consent = true,
       marketing_consent_at = CASE WHEN marketing_consent IS TRUE THEN marketing_consent_at ELSE now() END,
       updated_at = now()
     WHERE role = 'learner' AND lower(btrim(email)) = ANY($1::text[])`,
    [normalized],
  )
}

export async function marketingOptInByCourseEmail(
  pool: Pick<Pool, 'query'>,
  courseIds: number[],
  emails: string[],
): Promise<Map<string, boolean>> {
  const index = new Map<string, boolean>()
  if (!courseIds.length || !emails.length) return index
  const {rows} = await pool.query<{course_id: number; email: string | null; marketing_opt_in: boolean}>(
    `SELECT course_id, email, marketing_opt_in
     FROM course_consents
     WHERE course_id = ANY($1::int[])
       AND lower(btrim(email)) = ANY($2::text[])`,
    [courseIds, emails],
  )
  for (const row of rows) {
    const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : ''
    if (!email) continue
    const key = `${row.course_id}|${email}`
    if (row.marketing_opt_in) index.set(key, true)
    else if (!index.has(key)) index.set(key, false)
  }
  return index
}
