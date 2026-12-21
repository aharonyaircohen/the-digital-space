import {getPayload} from 'payload'
import config from '@payload-config'
import {clientIpFromHeaders} from '../../../../../../landing/coupon-rate'
import {findInterestCourse, interestPagePath, submitInterest} from '../../../../../../landing/interest'
import {parseInterestForm} from '../../../../../../landing/interest-parse'

function back(slug: string, search: {sent?: string; error?: string}) {
  const url = new URL(interestPagePath(slug), 'http://local.invalid')
  if (search.sent) url.searchParams.set('sent', search.sent)
  if (search.error) url.searchParams.set('error', search.error)
  return new Response(null, {status: 303, headers: {Location: url.pathname + url.search, 'Cache-Control': 'no-store'}})
}

function missing() {
  return new Response(null, {status: 404, headers: {'Cache-Control': 'no-store'}})
}

export async function POST(request: Request, {params}: {params: Promise<{slug: string}>}) {
  const {slug} = await params
  const payload = await getPayload({config})
  const migrated=await payload.db.pool.query('SELECT p.id FROM course_registration_policies p JOIN courses c ON c.id=p.course_id WHERE c.slug=$1',[slug])
  if (migrated.rows.length) return missing()
  if (!(await findInterestCourse(payload, slug))) return missing()
  const parsed = parseInterestForm(await request.formData())
  if (!parsed.ok) return back(slug, {error: 'invalid'})
  try {
    const result = await submitInterest(
      {...parsed.value, slug, ip: clientIpFromHeaders(request.headers)},
      {pool: payload.db.pool, create: args => payload.create(args)},
    )
    if (result.status === 'rate_limited') return back(slug, {error: 'rate'})
    if (result.status === 'not_found') return missing()
    // Both a stored row and a filled honeypot get the same generic success page.
    return back(slug, {sent: '1'})
  } catch {
    return back(slug, {error: 'invalid'})
  }
}
