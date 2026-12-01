import { getPayload } from 'payload'
import config from '@payload-config'
import { linkSecret } from '../../../emails/config'
import { verifyUnsubscribe } from '../../../emails/links'
import { unsubscribeEnrollment } from '../../../emails/worker'
import { confirmResponse, errorResponse, invalidResponse, notFoundResponse, unsubscribeResultResponse } from './view'

function verified(request: Request) {
  const secret = linkSecret()
  if (!secret) return {disabled: true as const}
  return {link: verifyUnsubscribe(secret, new URL(request.url).searchParams)}
}

// GET only confirms, so link scanners cannot unsubscribe anyone. POST applies it; mail clients
// use the same POST for RFC 8058 one-click unsubscribe.
export async function GET(request: Request) {
  const check = verified(request)
  if ('disabled' in check) return notFoundResponse()
  if (!check.link) return invalidResponse()
  const action = new URL(request.url).pathname + new URL(request.url).search
  return confirmResponse(action)
}

export async function POST(request: Request) {
  const check = verified(request)
  if ('disabled' in check) return notFoundResponse()
  if (!check.link) return invalidResponse()
  try {
    const payload = await getPayload({config})
    const removed = await unsubscribeEnrollment(payload.db.pool, check.link.userId, check.link.courseId)
    return unsubscribeResultResponse(removed)
  } catch {
    return errorResponse()
  }
}
