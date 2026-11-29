import {isIP} from 'node:net'
import type {PoolClient} from 'pg'

export const COUPON_GUESS_LIMIT = 8
export const COUPON_GUESS_WINDOW_MS = 15 * 60 * 1000

export function clientIpFromHeaders(headers: Headers): string {
  // The ingress proxy appends the peer address to any forwarded chain.
  const forwarded = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
  return forwarded && isIP(forwarded) ? forwarded : '0.0.0.0'
}

export function isGuessLimited(count: number, limit = COUPON_GUESS_LIMIT): boolean {
  return count >= limit
}

export async function lockCouponGuessKeys(client: PoolClient, ip: string, email: string): Promise<void> {
  // Always lock IP before email so concurrent attempts cannot share a stale count.
  await client.query('SELECT pg_advisory_xact_lock(734821, hashtext($1))', [ip])
  await client.query('SELECT pg_advisory_xact_lock(734822, hashtext($1))', [email])
}

export async function countRecentGuesses(
  client: PoolClient,
  ip: string,
  email: string,
  now = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - COUPON_GUESS_WINDOW_MS)
  const result = await client.query<{count: string}>(
    `SELECT GREATEST(COUNT(*) FILTER (WHERE ip = $2), COUNT(*) FILTER (WHERE email = $3))::text AS count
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
