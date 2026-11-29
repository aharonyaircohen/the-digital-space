import {parseConsentForm, recordConsentAndPaymentUrl} from '../../../../../../landing/consent'
import {consentPath} from '../../../../../../landing/site'

function back(error: string) {
  const url = new URL(consentPath, 'http://local.invalid')
  url.searchParams.set('error', error)
  return new Response(null, {status: 303, headers: {Location: url.pathname + url.search, 'Cache-Control': 'no-store'}})
}

export async function POST(request: Request) {
  const data = await request.formData()
  const parsed = parseConsentForm(data)
  if (!parsed.ok) return back(parsed.error)
  const result = await recordConsentAndPaymentUrl(parsed.value)
  if (!result.ok) return back(result.error)
  return new Response(null, {status: 303, headers: {Location: result.payUrl, 'Cache-Control': 'no-store'}})
}
