import type {Endpoint, PayloadRequest} from 'payload'
import {verifyReadOnly} from './parity-readonly.mjs'
import {seedSurveyFixture, surveyFixtureAllowed} from '../staging/survey-fixture.ts'

const headers = {'Cache-Control':'private, no-store', Vary:'Cookie, Authorization, Origin'}
const reply = (value: unknown, status = 200) => Response.json(value, {status, headers})
const admin = (req: PayloadRequest) => req.user?.collection === 'users' && req.user.role === 'admin'
  && !req.user.disabled && Number.isSafeInteger(req.user.id) && req.user.id > 0
const noParameters = (req: PayloadRequest) => !new URL(req.url!).search && !req.body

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
  if (req.method !== 'POST' || !noParameters(req)) return reply({error:'Invalid request'}, 400)
  try {
    return reply({ok:true, ...await seedSurveyFixture(req.payload.db.pool, req.user!.id)})
  } catch { return reply({error:'Staging fixture unavailable'}, 503) }
}

export const surveyVerificationEndpoints: Endpoint[] = [
  {path:'/survey-parity-verify', method:'get', handler:surveyParityVerification},
  {path:'/survey-staging-fixture', method:'post', handler:surveyStagingFixture},
]
