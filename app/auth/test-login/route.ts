import config from '@payload-config'
import { getPayload } from 'payload'
import { handleTestLogin } from '../../../auth/test-login'

export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  const payload = await getPayload({ config })
  return handleTestLogin(payload, request)
}