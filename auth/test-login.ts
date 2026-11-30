import { generatePayloadCookie } from 'payload/shared'
import { normalizeStudentEmail } from '../students/enroll.ts'
import type { Payload } from 'payload'

type TestLoginUser = { role?: string | null; disabled?: boolean | null; testUser?: boolean | null } | null | undefined

export function testLoginEligible(user: TestLoginUser): boolean {
  return !!user && user.role === 'learner' && user.disabled !== true && user.testUser === true
}

export async function handleTestLogin(payload: Payload, request: Request): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' }

  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers })
  }

  const origin = request.headers.get('origin')
  const expectedOrigin = payload.config.serverURL || new URL(request.url).origin
  if (origin !== expectedOrigin) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers })
  }

  if (!body || typeof body !== 'object') {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), { status: 400, headers })
  }

  const { email, password } = body as { email?: unknown; password?: unknown }

  if (typeof email !== 'string' || typeof password !== 'string' || email.length === 0 || password.length === 0) {
    return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 400, headers })
  }

  if (email.length > 254 || password.length > 1024) {
    return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 400, headers })
  }

  const normalised = normalizeStudentEmail(email)

  const userResult = await payload.find({
    collection: 'users',
    where: { email: { equals: normalised } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    select: { role: true, disabled: true, testUser: true, email: true },
  })

  const user = userResult.docs[0]
  if (!user || !testLoginEligible(user)) {
    return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 401, headers })
  }

  let loginResult: Awaited<ReturnType<Payload['login']>>
  try {
    loginResult = await payload.login({ collection: 'users', data: { email: normalised, password } })
  } catch {
    return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 401, headers })
  }

  const loggedInUser = loginResult.user as TestLoginUser
  if (!loginResult.token || !testLoginEligible(loggedInUser)) {
    return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 401, headers })
  }

  const cookie = generatePayloadCookie({
    collectionAuthConfig: payload.collections.users.config.auth,
    cookiePrefix: payload.config.cookiePrefix,
    token: loginResult.token,
    returnCookieAsObject: true,
  }) as { name: string; value: string; domain?: string; path?: string; maxAge?: number; expires?: string; httpOnly?: boolean; secure?: boolean; sameSite?: 'Lax' | 'None' | 'Strict' }

  const cookieParts = [`${cookie.name}=${cookie.value}`, `Path=${cookie.path || '/'}`]
  if (cookie.domain) cookieParts.push(`Domain=${cookie.domain}`)
  if (cookie.maxAge) cookieParts.push(`Max-Age=${cookie.maxAge}`)
  else if (cookie.expires) cookieParts.push(`Expires=${cookie.expires}`)
  if (cookie.httpOnly) cookieParts.push('HttpOnly')
  if (cookie.secure) cookieParts.push('Secure')
  if (cookie.sameSite) cookieParts.push(`SameSite=${cookie.sameSite}`)

  const responseHeaders = new Headers(headers)
  responseHeaders.set('Set-Cookie', cookieParts.join('; '))

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: responseHeaders })
}