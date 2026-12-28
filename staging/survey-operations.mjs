import {compactVerify, importSPKI} from 'jose'
import {createPublicKey} from 'node:crypto'
import {parsePostgresUrl} from '../deployment/migration-urls.mjs'

export const stagingIdentity = Object.freeze({service:'srv-dc3hk5gu01pc73emb7n0', hostname:'course-hub-private-preview.onrender.com', databaseId:'dpg-dcnam6lckfvc73db38e0-a', databaseHost:'dpg-dcnam6lckfvc73db38e0-a', database:'course_hub_private_preview_db_20261225', port:5432})
/** Shared fail-closed deployment boundary; operation flags remain caller-owned.
 * @param {Readonly<Record<string, string | undefined>>} env
 */
export function surveyStagingAllowed(env = process.env) {
  try {
    const db = parsePostgresUrl(env.DATABASE_URL, 'DATABASE_URL')
    return env.APP_ENV === 'staging' && env.RENDER === 'true'
      && env.RENDER_SERVICE_ID === stagingIdentity.service
      && env.RENDER_EXTERNAL_HOSTNAME === stagingIdentity.hostname
      && env.EMAIL_SENDING_ENABLED === 'false'
      && db.hostname === stagingIdentity.databaseHost && db.database === stagingIdentity.database
      && db.port === String(stagingIdentity.port)
  } catch { return false }
}
export const manifestFields = ['version','purpose','environment',...Object.keys(stagingIdentity),'deploy','commit','expectedEpoch','operationId','holdId','operatorRecord','evidenceHash','observedStart','observedEnd','issuedAt','expiresAt']
export function requireFreshManifest(m, now = Date.now()) {
  if (![m.observedStart,m.observedEnd,m.issuedAt,m.expiresAt].every(Number.isSafeInteger)
    || m.observedStart > m.observedEnd || m.observedEnd > m.issuedAt || m.issuedAt > now + 5000
    || now - m.observedStart > 120000 || m.expiresAt - m.observedStart > 120000
    || m.expiresAt <= now || m.expiresAt <= m.issuedAt) throw new Error('Manifest expired')
}
/** @param {unknown} envelope @param {Readonly<Record<string, string | undefined>>} env */
export async function verifyOperationsManifest(envelope, env = process.env) {
  if (!envelope || Object.keys(envelope).join(',') !== 'manifest' || typeof envelope.manifest !== 'string' || envelope.manifest.length > 10000) throw new Error('Invalid manifest')
  const pem = env.CMS_SURVEY_OPERATIONS_PUBLIC_KEY || ''
  if (createPublicKey(pem).asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 key required')
  const {payload,protectedHeader} = await compactVerify(envelope.manifest, await importSPKI(pem, 'EdDSA'), {algorithms:['EdDSA']})
  if (Object.keys(protectedHeader).sort().join(',') !== 'alg,typ' || protectedHeader.typ !== 'cms-survey-cutover+jws') throw new Error('Invalid header')
  const m = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(payload))
  if (!m || Object.keys(m).sort().join(',') !== [...manifestFields].sort().join(',') || m.version !== 1
    || !['commit','deploy','operationId','holdId','evidenceHash'].every(key => typeof m[key] === 'string')
    || m.purpose !== 'survey-staging-initial-cutover' || m.environment !== 'staging' || m.expectedEpoch !== 0
    || Object.entries(stagingIdentity).some(([key,value]) => m[key] !== value)
    || !/^[a-f0-9]{40}$/.test(m.commit) || m.commit !== env.RENDER_GIT_COMMIT
    || !/^dep-[a-z0-9]+$/.test(m.deploy)
    || m.service !== env.RENDER_SERVICE_ID || m.hostname !== env.RENDER_EXTERNAL_HOSTNAME
    || m.holdId !== env.CMS_SURVEY_OPERATIONS_HOLD_ID
    || !/^[a-zA-Z0-9_-]{16,100}$/.test(m.operationId) || !/^[a-zA-Z0-9_-]{16,100}$/.test(m.holdId)
    || typeof m.operatorRecord !== 'string' || m.operatorRecord.length < 40 || m.operatorRecord.length > 2000
    || !/^[a-f0-9]{64}$/.test(m.evidenceHash)) throw new Error('Manifest identity mismatch')
  requireFreshManifest(m)
  return m
}

// Enabled only on staging. Operations keep this hold and deployment exclusivity
// from evidence collection through commit/rollback; old CLIs are retired by ops.
export function surveyMaintenanceHeld(env = process.env) {
  return env.APP_ENV === 'staging' && !!env.CMS_SURVEY_OPERATIONS_HOLD_ID
}
export function requireSurveyWritesOpen() {
  if (surveyMaintenanceHeld()) throw new Error('Survey maintenance in progress')
}

/** Keep every statement inside the overall budget, including multi-query helpers. */
export function deadlineConnection(connection, deadline, fresh) {
  return new Proxy(connection, {get(target, property) {
    if (property !== 'query') return Reflect.get(target, property)
    return async (...args) => {
      fresh()
      const remaining = Math.max(1, Math.min(15000, deadline - Date.now()))
      await target.query("SELECT set_config('statement_timeout',$1,true)", [String(remaining)])
      const result = await target.query(...args)
      fresh()
      return result
    }
  }})
}
