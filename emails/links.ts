import { createHmac, timingSafeEqual } from 'node:crypto'

function signature(secret: string, userId: number, courseId: number) {
  return createHmac('sha256', secret).update(`course-email-unsubscribe:${userId}:${courseId}`).digest('base64url').slice(0, 32)
}

export function unsubscribeUrl(serverURL: string, secret: string, userId: number, courseId: number) {
  const url = new URL('/emails/unsubscribe', serverURL)
  url.searchParams.set('u', String(userId))
  url.searchParams.set('c', String(courseId))
  url.searchParams.set('t', signature(secret, userId, courseId))
  return url.href
}

export function verifyUnsubscribe(secret: string, params: URLSearchParams) {
  const userId = Number(params.get('u'))
  const courseId = Number(params.get('c'))
  const token = params.get('t') ?? ''
  if (!Number.isSafeInteger(userId) || userId < 1 || !Number.isSafeInteger(courseId) || courseId < 1) return null
  const expected = Buffer.from(signature(secret, userId, courseId))
  const given = Buffer.from(token)
  return given.length === expected.length && timingSafeEqual(given, expected) ? {userId, courseId} : null
}

export function courseUrl(serverURL: string, courseId: number) {
  return new URL(`/learn/${courseId}`, serverURL).href
}
