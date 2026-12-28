import type {Payload} from 'payload'
import {googleConfig} from '../auth/google-config.ts'
import {googleSessionCookie, requestCookie} from '../auth/google-tokens.ts'
import {store} from '../auth/google-store.ts'
import {sameOrigin} from '../offering/request.ts'
import {chronicDehydrationEntry, chronicDehydrationOpenEnabled} from './chronic-dehydration-policy.ts'
import {enrollFreeCourse} from './free-enrollment-postgres.ts'

const privateHeaders = {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}
export async function submitFreeEnrollment(request: Request, getPayload: () => Promise<Payload>) {
  const cfg = googleConfig()
  if (!chronicDehydrationOpenEnabled() || !cfg) return new Response(null, {status: 404, headers: privateHeaders})
  if (request.method !== 'POST' || !sameOrigin(request, cfg.origin)
    || request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    return new Response(null, {status: 403, headers: privateHeaders})
  }
  const back = (notice: string) => new Response(null, {status: 303,
    headers: {...privateHeaders, Location: chronicDehydrationEntry + '?notice=' + notice}})
  try {
    const payload = await getPayload()
    const session = requestCookie(request, googleSessionCookie)
    const userId = session ? await store(payload).userID(session) : null
    if (!userId) return back('google_retry')
    const db = await payload.db.pool.connect()
    try {
      await db.query('BEGIN')
      const result = await enrollFreeCourse(db, userId)
      await db.query('COMMIT')
      return 'courseId' in result ? new Response(null, {status: 303,
        headers: {...privateHeaders, Location: '/learn/' + result.courseId}}) : back('google_denied')
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally { db.release() }
  } catch { return back('google_retry') }
}
