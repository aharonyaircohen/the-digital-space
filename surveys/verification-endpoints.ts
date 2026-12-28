import {closeStagingSurveyRollback} from '../staging/survey-close-rollback.ts'
import {surveyStagingAllowed} from '../staging/survey-operations.mjs'
import type {Endpoint, PayloadRequest} from 'payload'
import {verifyReadOnly} from './parity-readonly.mjs'
import {seedSurveyFixture, surveyFixtureAllowed} from '../staging/survey-fixture.ts'

import {reconcileStagingSurveys, surveyReconciliationAllowed} from '../staging/survey-reconciliation.ts'

const headers = {'Cache-Control':'private, no-store', Vary:'Cookie, Authorization, Origin'}
const reply = (value: unknown, status = 200) => Response.json(value, {status, headers})
const admin = (req: PayloadRequest) => req.user?.collection === 'users' && req.user.role === 'admin'
  && !req.user.disabled && Number.isSafeInteger(req.user.id) && req.user.id > 0
const noParameters = (req: PayloadRequest) => !new URL(req.url!).search && !req.body
const noPostParameters = async (req: PayloadRequest) => {
  if (new URL(req.url!).search || req.signal?.aborted) return false
  if (!req.body) return true
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let complete = false
  let stop!: () => void
  const interrupted = new Promise<null>(resolve => {
    stop = () => { stopped = true; resolve(null) }
  })
  try {
    reader = req.body.getReader()
    req.signal?.addEventListener('abort', stop, {once:true})
    deadline = setTimeout(stop, 1000)
    if (req.signal?.aborted) stop()
    // Bound both stream work and total wait; a closed stream alone proves emptiness.
    let emptyChunks = 0
    while (!stopped) {
      const result = await Promise.race([reader.read(), interrupted])
      if (!result || stopped || req.signal?.aborted) return false
      if (result.done) { complete = true; return true }
      if (result.value.byteLength || ++emptyChunks > 8) return false
    }
    return false
  } catch { return false }
  finally {
    clearTimeout(deadline)
    req.signal?.removeEventListener('abort', stop)
    try {
      // Cancellation is best effort: an uncooperative source must not delay rejection.
      if (reader && !complete) void reader.cancel().catch(() => {})
    } finally { reader?.releaseLock() }
  }
}

export async function surveyParityVerification(req: PayloadRequest) {
  if (!admin(req)) return reply({error:'Forbidden'}, 403)
  if (req.method !== 'GET' || !noParameters(req)) return reply({error:'Invalid request'}, 400)
  try {
    const active = await req.payload.db.pool.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND NOT disabled", [req.user!.id])
    if (!active.rowCount) return reply({error:'Forbidden'}, 403)
    const proof = await verifyReadOnly(req.payload.db.pool)
    return reply({ok:proof.ok, state:proof.state, catalog:proof.catalog, parity:proof.parity}, proof.ok ? 200 : 503)
  } catch { return reply({error:'Parity verification unavailable'}, 503) }
}

export async function surveyStagingFixture(req: PayloadRequest) {
  if (!admin(req)) return reply({error:'Forbidden'}, 403)
  if (!surveyFixtureAllowed()) return reply({error:'Forbidden'}, 403)
  const origin = req.payload.config.serverURL
  if (!origin || req.headers.get('origin') !== origin) return reply({error:'Forbidden'}, 403)
  if (req.method !== 'POST' || !await noPostParameters(req)) return reply({error:'Invalid request'}, 400)
  try {
    return reply({ok:true, ...await seedSurveyFixture(req.payload.db.pool, req.user!.id)})
  } catch { return reply({error:'Staging fixture unavailable'}, 503) }
}

export async function surveyStagingReconcile(req: PayloadRequest) {
  if (!admin(req) || !surveyReconciliationAllowed()) return reply({error:'Forbidden'}, 403)
  const origin = req.payload.config.serverURL
  if (!origin || req.headers.get('origin') !== origin) return reply({error:'Forbidden'}, 403)
  if (req.method !== 'POST' || new URL(req.url!).search || req.headers.get('content-type') !== 'application/json') return reply({error:'Invalid request'}, 400)
  let envelope: unknown
  try {
    // Stream to a hard cap; Content-Length is untrusted and may be absent.
    const reader = req.body?.getReader()
    if (!reader) return reply({error:'Invalid request'}, 400)
    const chunks: Uint8Array[] = []; let size = 0
    for (;;) {
      const {value,done} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 12000) { await reader.cancel(); return reply({error:'Invalid request'},400) }
      chunks.push(value)
    }
    envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const {verifyOperationsManifest} = await import('../staging/survey-operations.mjs')
    await verifyOperationsManifest(envelope)
  } catch { return reply({error:'Invalid operations manifest'},400) }
  try {
    return reply({ok:true, ...await reconcileStagingSurveys(req.payload.db.pool, req.user!.id, process.env, envelope)})
  } catch {
    return reply({error:'Staging reconciliation unavailable'},503)
  }
}

export async function surveyStagingCloseRollback(req: PayloadRequest) {
  if (!admin(req) || !surveyStagingAllowed()) return reply({error:'Forbidden'}, 403)
  const origin = req.payload.config.serverURL
  if (!origin || req.headers.get('origin') !== origin) return reply({error:'Forbidden'}, 403)
  if (req.method !== 'POST' || !await noPostParameters(req)) return reply({error:'Invalid request'}, 400)
  try {
    return reply({ok:true, ...await closeStagingSurveyRollback(req.payload.db.pool, req.user!.id)})
  } catch { return reply({error:'Staging rollback closure unavailable'}, 503) }
}

export const surveyVerificationEndpoints: Endpoint[] = [
  {path:'/survey-staging-close-rollback', method:'post', handler:surveyStagingCloseRollback},
  {path:'/survey-parity-verify', method:'get', handler:surveyParityVerification},
  {path:'/survey-staging-fixture', method:'post', handler:surveyStagingFixture},
  {path:'/survey-staging-reconcile', method:'post', handler:surveyStagingReconcile},
]
