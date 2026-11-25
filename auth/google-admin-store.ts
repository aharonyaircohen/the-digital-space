import { createHash } from 'node:crypto'
import { JWTAuthentication, type AuthStrategy, type Payload } from 'payload'
import { googleAdminCookie, googleAdminPilot, googleAdminStrategyName, type GoogleAdminConfig } from './google-admin-config'
import { ownerSubjectDigest } from './google-owner-binding'
import { opaque, requestCookie } from './google-store'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const shape = /^[\w-]{43}$/
export const adminAttemptLifetime = 300
export const adminSessionLifetime = 3600
const idle = 900

export function adminStore(payload: Payload, settings: GoogleAdminConfig) {
  const query = payload.db.pool.query.bind(payload.db.pool)
  return {
    async isProvisioned() {
      const {rows} = await query(`SELECT u.id FROM users AS u JOIN google_admin_owner_binding AS b ON b.principal_id=u.id
        WHERE u.id=$1 AND b.slot=1 AND b.issuer=$2 AND u.role='admin' AND u.google_owner_principal IS TRUE`,
      [settings.principalID,settings.issuer])
      return rows.length === 1
    },
    async start(browser: string, nonce: string, previous: string | null) {
      await query('DELETE FROM google_admin_attempts WHERE expires_at <= now()')
      const {rowCount} = await query(`INSERT INTO google_admin_attempts(browser_hash,nonce_hash,prior_hash,generation,expires_at)
        SELECT $1,$2,$3,$4,now()+$5*interval '1 second' WHERE (SELECT count(*) FROM google_admin_attempts)<100
        ON CONFLICT(browser_hash) DO UPDATE SET nonce_hash=EXCLUDED.nonce_hash,prior_hash=EXCLUDED.prior_hash,
          generation=EXCLUDED.generation,expires_at=EXCLUDED.expires_at`,
      [hash(browser),hash(nonce),previous && shape.test(previous) ? hash(previous) : null,settings.generation,adminAttemptLifetime])
      if (rowCount !== 1) throw new Error('Admin attempt capacity')
    },
    async exists(browser: string) {
      if (!shape.test(browser)) return false
      const {rows} = await query('SELECT 1 FROM google_admin_attempts WHERE browser_hash=$1 AND generation=$2 AND expires_at>now()', [hash(browser),settings.generation])
      return rows.length === 1
    },
    async consume(browser: string, nonce: string): Promise<{priorHash: string | null} | null> {
      if (!shape.test(browser) || !shape.test(nonce)) return null
      const {rows} = await query(`DELETE FROM google_admin_attempts WHERE browser_hash=$1 AND nonce_hash=$2
        AND generation=$3 AND expires_at>now() RETURNING prior_hash`, [hash(browser),hash(nonce),settings.generation])
      return rows.length ? {priorHash: rows[0].prior_hash} : null
    },
    async issue(priorHash: string | null, verifiedSubject: string) {
      await query('DELETE FROM google_admin_sessions WHERE expires_at<=now() OR idle_until<=now()')
      const session=opaque()
      const {rowCount} = await query(`INSERT INTO google_admin_sessions(session_hash,user_id,subject_hash,generation,expires_at,idle_until)
        SELECT $1,principal.id,b.subject_hash,$3,now()+$4*interval '1 second',now()+$5*interval '1 second' FROM users AS principal
        JOIN google_admin_owner_binding AS b ON b.principal_id=principal.id
        WHERE principal.id=$6 AND principal.role='admin' AND principal.google_owner_principal IS TRUE
          AND b.slot=1 AND b.issuer=$7 AND b.subject_hash=$2`,
      [hash(session),ownerSubjectDigest(verifiedSubject),settings.generation,adminSessionLifetime,idle,settings.principalID,settings.issuer])
      if (rowCount === 1 && priorHash && /^[a-f0-9]{64}$/.test(priorHash))
        await query('DELETE FROM google_admin_sessions WHERE session_hash=$1 AND user_id=$2', [priorHash, settings.principalID])
      return rowCount === 1 ? session : null
    },
    async revoke(session: string | null) {
      if (session && shape.test(session)) await query('DELETE FROM google_admin_sessions WHERE session_hash=$1', [hash(session)])
    },
    async active(session: string) {
      if (!shape.test(session)) return false
      const {rows} = await query(`UPDATE google_admin_sessions AS session
        SET idle_until=LEAST(session.expires_at,now()+$5*interval '1 second') FROM users AS principal
        JOIN google_admin_owner_binding AS b ON b.principal_id=principal.id
        WHERE session.session_hash=$1 AND session.user_id=$2 AND b.slot=1 AND b.issuer=$3
          AND session.subject_hash=b.subject_hash AND session.generation=$4
          AND session.expires_at>now() AND session.idle_until>now() AND principal.id=session.user_id
          AND principal.google_owner_principal IS TRUE AND principal.role='admin' RETURNING session.user_id`,
      [hash(session),settings.principalID,settings.issuer,settings.generation,idle])
      return rows.length === 1
    },
  }
}

export const googleAdminStrategy: AuthStrategy = {
  name: googleAdminStrategyName,
  async authenticate({headers,payload,req,isGraphQL}) {
    const settings = googleAdminPilot()
    const cookie = requestCookie({headers}, googleAdminCookie)
    if (!settings || !cookie) return {user: null}
    const native = await JWTAuthentication({headers,payload,req,isGraphQL})
    if (native.user?.role === 'admin') return native
    if (!await adminStore(payload,settings).active(cookie)) return {user: null}
    const {docs} = await payload.find({collection:'users',where:{and:[{id:{equals:settings.principalID}},{role:{equals:'admin'}},{googleOwnerPrincipal:{equals:true}}]},
      depth:0,limit:1,overrideAccess:true,select:{email:true,role:true,createdAt:true,updatedAt:true}})
    return {user: docs[0] ? {...docs[0],collection:'users',_strategy:googleAdminStrategyName} : null}
  },
}
