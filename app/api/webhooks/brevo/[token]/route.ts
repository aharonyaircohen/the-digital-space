import config from '@payload-config'
import { getPayload } from 'payload'
import { handleBrevoWebhook } from '../../../../../emails/brevo-webhook'

export async function POST(request: Request, {params}: {params: Promise<{token: string}>}) {
  const {token} = await params
  return handleBrevoWebhook(request, token, {
    getDb: async () => (await getPayload({config})).db.pool,
  })
}
