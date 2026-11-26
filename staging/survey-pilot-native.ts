import type { Payload } from 'payload'
import { stripGoogleAdminCookies } from '../auth/google-admin-config'

export function requireSurveyQaDatabase() {
  if (process.env.NODE_ENV === 'production' || process.env.RENDER || process.env.PAYLOAD_RENDER_STAGING ||
      process.env.SURVEY_NATIVE_LOCAL_PROOF !== '1') throw new Error('Native survey fixture disabled')
  const configured = new URL(process.env.DATABASE_URL ?? 'invalid:')
  if (!['postgres:', 'postgresql:'].includes(configured.protocol) || configured.hostname !== '127.0.0.1' ||
      !configured.port || configured.search || configured.hash || !/^\/course_survey_qa_[a-z0-9_]+$/.test(configured.pathname)) {
    throw new Error('Native survey requires a disposable loopback database')
  }
  return configured.pathname.slice(1)
}

/** Synthetic local-only adapter, not registered in Payload or exposed by a route. */
export async function submitNativeSurvey(payload: Payload, headers: Headers, input: {assignmentId: unknown; score: unknown}) {
  const db = requireSurveyQaDatabase()
  const { assignmentId, score } = input
  if (typeof assignmentId !== 'number' || !Number.isInteger(assignmentId) || assignmentId < 1 || assignmentId > 2_147_483_647 ||
      typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5) return 'invalid'

  const client = await payload.db.pool.connect()
  try {
    const identity = await client.query<{name:string; host:string}>(
      'SELECT current_database() AS name, host(inet_server_addr()) AS host',
    )
    if (identity.rows[0]?.name !== db || identity.rows[0]?.host !== '127.0.0.1') {
      throw new Error('Native survey connection did not match the disposable database')
    }
    const { user } = await payload.auth({ headers: stripGoogleAdminCookies(new Headers(headers)) })
    if (user?.role !== 'learner' || typeof user.id !== 'number') return 'unavailable'
    const result = await client.query<{outcome:string}>(
      'SELECT survey_pilot_qa.submit($1::int, $2::int, $3::int) AS outcome', [assignmentId, user.id, score],
    )
    const outcome = result.rows[0]?.outcome
    if (outcome === 'inserted' || outcome === 'duplicate' || outcome === 'unavailable' || outcome === 'invalid') return outcome
    throw new Error('Unexpected native survey fixture response')
  } finally {
    client.release()
  }
}
