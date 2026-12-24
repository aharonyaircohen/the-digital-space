import {createHmac} from 'node:crypto'
import {isIP} from 'node:net'
import {inTransaction, type Pool} from '../database/transaction.ts'
import {WaitlistError, productionProxyReady, STAGING_ORIGIN, type Env} from './policy.ts'
export function rateToken(kind: string, value: string) {
  const secret = process.env.WAITLIST_RATE_SECRET
  if (!secret || secret.length<32) throw new WaitlistError(503,'rate_unavailable')
  return createHmac('sha256', secret).update(kind+'\0'+value).digest('hex')
}
export function clientIP(headers: Headers, env: Env = process.env) {
  // Render appends the peer address to X-Forwarded-For. The operator must verify
  // that boundary and prevent direct ingress before opting in; earlier hops and
  // alternate client-controlled headers are never authoritative.
  const trustedProduction = productionProxyReady(env)
  const trustedStaging = env.APP_ENV === 'staging' && env.WAITLIST_TRUST_RENDER_PROXY === 'true'
    && env.WAITLIST_ORIGIN === STAGING_ORIGIN
    && (env.SERVER_URL === undefined || env.SERVER_URL === STAGING_ORIGIN)
  if (trustedProduction || trustedStaging) {
    const value = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? ''
    if (!value.includes('%') && isIP(value)) return value
  }
  // Only non-Production fixtures may share the legacy fallback bucket.
  return env.APP_ENV === 'production' ? null : 'unknown'
}
export async function admit(pool: Pool, key: string, limit: number, kind = 'ip', windowSeconds = 900) {
  try {
    return await inTransaction(pool, async db => {
      await db.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='3s'")
      const token = rateToken(kind,key)
      const bucket = Math.floor(Date.now()/(windowSeconds*1000))
      // Coarse admission owns global capacity once per request; contacts suppress only their own token.
      const keys = [kind+':'+token+':'+bucket,...(kind==='contact'?[]:[kind+':global:'+bucket])].sort()
      let allowed = true
      for (const id of keys) {
        await db.query('SELECT pg_advisory_xact_lock(317031,hashtext($1))',[id])
        const {rows:[row]} = await db.query(`INSERT INTO waitlist_rate_buckets(id,count,expires_at) VALUES($1,1,to_timestamp($2))
          ON CONFLICT(id) DO UPDATE SET count=least(waitlist_rate_buckets.count+1,1000000000) RETURNING count`,[id,(bucket+2)*windowSeconds])
        const cap = id.includes(':global:') ? Number(process.env.WAITLIST_GLOBAL_LIMIT || 1000) : limit
        if (!Number.isSafeInteger(cap) || cap < 1 || row.count>cap) allowed=false
      }
      return allowed
    })
  } catch {throw new WaitlistError(503,'rate_unavailable')}
}
export async function admitContact(pool: Pool, contacts: string[]) {
  // Contact-specific admission is silent, never a public enumeration response.
  for (const contact of contacts.sort()) if (!await admit(pool,contact,20,'contact')) return false
  return true
}
