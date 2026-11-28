import {createHash} from 'node:crypto'
import type {Payload} from 'payload'

export const googleOwnerIssuer = 'https://accounts.google.com'
export const validGoogleSubject = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,255}$/.test(value)

// Different digest namespace from every browser token and the learner identity.
export function ownerSubjectDigest(subject: string) {
  return createHash('sha256').update('tdspace:google-admin-owner:v1\0').update(googleOwnerIssuer).update('\0').update(subject).digest('hex')
}

export type OwnerProvisionDecision = {status: 'created' | 'unchanged'; principalID: number}
const internalAccount = 'tdspace-owner-principal@example.invalid'

type OwnerSource = {sourceID: number; expectedEmail: string}
const ownerEmail = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 254) return null
  const normalized=value.trim().toLowerCase()
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized) ? normalized : null
}

export function googleOwnerProvisionSource(env = process.env): OwnerSource | null {
  if (env.GOOGLE_ADMIN_PROVISION_ON_START !== '1' ||
      env.GOOGLE_ADMIN_PILOT === '1' || env.RENDER !== 'true' || env.PAYLOAD_RENDER_STAGING !== '1' ||
      env.RENDER_EXTERNAL_HOSTNAME !== 'tdspace.onrender.com' || env.RENDER_SERVICE_ID !== 'srv-dc3itaq9lscs73b26tl0') return null
  const source = env.GOOGLE_ADMIN_PROVISION_LEARNER_ID
  const expectedEmail=ownerEmail(env.GOOGLE_ADMIN_PROVISION_EXPECTED_EMAIL)
  return source && /^[1-9]\d{0,9}$/.test(source) && Number(source) <= 2147483647 && expectedEmail
    ? {sourceID:Number(source),expectedEmail} : null
}

export async function provisionGoogleOwner(payload: Payload, {sourceID,expectedEmail}: OwnerSource): Promise<OwnerProvisionDecision> {
  const corroboration=ownerEmail(expectedEmail)
  if (!Number.isInteger(sourceID) || sourceID < 1 || sourceID > 2147483647 || !corroboration) throw new Error('Invalid source')
  const connection = await payload.db.pool.connect()
  try {
    await connection.query('BEGIN')
    // Serialize retries and concurrent boots without allowing a second binding.
    await connection.query('SELECT pg_advisory_xact_lock(1964994401,1835627128)')
    const {rows: sources} = await connection.query(`SELECT id, google_subject, email FROM users WHERE id=$1
      AND role='learner' AND google_subject IS NOT NULL FOR SHARE`, [sourceID])
    const subject: unknown = sources[0]?.google_subject
    if (sources.length !== 1 || !validGoogleSubject(subject)) throw new Error('Unverified source')
    if (ownerEmail(sources[0].email) !== corroboration) throw new Error('Source corroboration mismatch')
    const digest = ownerSubjectDigest(subject)
    const {rows: actors} = await connection.query('SELECT id FROM users WHERE google_subject=$1', [subject])
    if (actors.length !== 1 || actors[0].id !== sourceID) throw new Error('Ambiguous source')
    const {rows: bindings} = await connection.query(`SELECT source_learner_id, principal_id, issuer, subject_hash,
      u.role, u.google_owner_principal FROM google_admin_owner_binding AS b JOIN users AS u ON u.id=b.principal_id
      WHERE b.slot=1`)
    if (bindings.length !== 0) {
      const b=bindings[0]
      if (bindings.length!==1 || b.source_learner_id!==sourceID || b.issuer!==googleOwnerIssuer ||
          b.subject_hash!==digest || b.role!=='admin' || b.google_owner_principal!==true) throw new Error('Existing binding mismatch')
      await connection.query('COMMIT')
      return {status:'unchanged',principalID:b.principal_id}
    }
    // Do not alter any pre-existing record, even if someone used the reserved address.
    const {rows: hypotheses} = await connection.query(`SELECT id FROM users
      WHERE email=$1 OR google_owner_principal IS TRUE LIMIT 1`, [internalAccount])
    if (hypotheses.length) throw new Error('Pre-existing owner principal')
    // Native password hashes deliberately absent. Only the Google admin strategy can authenticate this row.
    const {rows: principals} = await connection.query(`INSERT INTO users(email,role,google_owner_principal)
      VALUES($1,'admin',true) RETURNING id`, [internalAccount])
    const principalID = principals[0].id
    await connection.query(`INSERT INTO google_admin_owner_binding(slot,principal_id,source_learner_id,issuer,subject_hash)
      VALUES(1,$1,$2,$3,$4)`, [principalID,sourceID,googleOwnerIssuer,digest])
    await connection.query('COMMIT')
    return {status:'created',principalID}
  } catch (error) {
    await connection.query('ROLLBACK').catch(()=>{})
    throw error
  } finally { connection.release() }
}
