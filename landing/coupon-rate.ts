import type {PoolClient} from 'pg'

export const COUPON_GUESS_LIMIT = 8
export const COUPON_GUESS_WINDOW_MS = 15 * 60 * 1000

export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first.slice(0, 64)
  }
  const real = headers.get('x-real-ip')?.trim()
  if (real) return real.slice(0, 64)
  return '0.0.0.0'
}

export function isGuessLimited(count: number, limit = COUPON_GUESS_LIMIT): boolean {
  return count >= limit
}

export async function countRecentGuesses(
  client: PoolClient,
  ip: string,
  email: string,
  now = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - COUPON_GUESS_WINDOW_MS)
  const result = await client.query<{count: string}>(
    `SELECT COUNT(*)::text AS count
     FROM coupon_guesses
     WHERE created_at >= $1
       AND (ip = $2 OR email = $3)`,
    [since, ip, email],
  )
  return Number(result.rows[0]?.count ?? 0)
}

export async function recordCouponGuess(
  client: PoolClient,
  ip: string,
  email: string,
  now = new Date(),
): Promise<void> {
  await client.query(
    `INSERT INTO coupon_guesses (ip, email, created_at) VALUES ($1, $2, $3)`,
    [ip, email, now],
  )
}
