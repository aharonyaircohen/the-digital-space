import config from '@payload-config'
import { getPayload } from 'payload'

export const dynamic = 'force-dynamic'

export async function GET() {
  let ready = false
  try {
    const payload = await getPayload({ config })
    const probe = { text: 'SELECT 1', query_timeout: 3_000 }
    await payload.db.pool.query(probe)
    ready = true
  } catch {
    // Avoid disclosing database configuration or errors to callers.
  }
  return Response.json({ status: ready ? 'ok' : 'unavailable' }, {
    status: ready ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  })
}
