import config from '@payload-config'
import { getPayload } from 'payload'
import { handleAccountNameUpdate } from '../../../auth/account-name'

export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  const payload = await getPayload({ config })
  return handleAccountNameUpdate(payload, request)
}
