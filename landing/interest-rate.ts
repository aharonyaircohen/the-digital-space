import type {PoolClient} from 'pg'

export const INTEREST_RATE_LIMIT = 5
export const INTEREST_RATE_WINDOW_MS = 15 * 60 * 1000

export function isInterestRateLimited(count: number, limit = INTEREST_RATE_LIMIT): boolean {
  return count >= limit
}

export async function lockInterestKeys(
  client: Pick<PoolClient, 'query'>,
  ip: string,
  email: string,
): Promise<void> {
  // Always lock IP before email so concurrent attempts cannot share a stale count.
  await client.query('SELECT pg_advisory_xact_lock(734831, hashtext($1))', [ip])
  await client.query('SELECT pg_advisory_xact_lock(734832, hashtext($1))', [email])
}

export async function countRecentInterestAttempts(
  client: Pick<PoolClient, 'query'>,
  ip: string,
  email: string,
  now = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - INTEREST_RATE_WINDOW_MS)
  const result = await client.query<{count: string}>(
    `SELECT GREATEST(COUNT(*) FILTER (WHERE ip = $2), COUNT(*) FILTER (WHERE email = $3))::text AS count
     FROM course_interest_attempts
     WHERE created_at >= $1
       AND (ip = $2 OR email = $3)`,
    [since, ip, email],
  )
  return Number(result.rows[0]?.count ?? 0)
}

export async function recordInterestAttempt(
  client: Pick<PoolClient, 'query'>,
  ip: string,
  email: string,
  now = new Date(),
): Promise<void> {
  await client.query(
    `INSERT INTO course_interest_attempts (ip, email, created_at) VALUES ($1, $2, $3)`,
    [ip, email, now],
  )
}
