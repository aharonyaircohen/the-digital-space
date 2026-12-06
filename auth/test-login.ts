import { commitTransaction, createLocalReq, initTransaction, killTransaction, type Payload, type PayloadRequest } from 'payload'
import { generatePayloadCookie } from 'payload/shared'
import { normalizeStudentEmail } from '../students/enroll.ts'
import { assertCommittedTestLoginEligible, assertTestLoginEligible, testLoginContext } from './test-login-guard.ts'

type TestLoginUser = { role?: string | null; disabled?: boolean | null; testUser?: boolean | null } | null | undefined

export function testLoginEligible(user: TestLoginUser): boolean {
  return !!user && user.role === 'learner' && user.disabled !== true && user.testUser === true
}

export async function handleTestLogin(
  payload: Payload,
  request: Request,
  hooks?: {
    beforeLogin?: (req: PayloadRequest, userId: number | string) => Promise<void>
    afterLogin?: (req: PayloadRequest, userId: number | string) => Promise<void>
  } // test seam only
): Promise<Response> {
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

  // Create a local request with the test login context marker
  // and start a transaction so all checks and the login happen atomically
  const req = await createLocalReq({ context: { [testLoginContext]: true } }, payload)
  const shouldCommit = await initTransaction(req)
  if (!shouldCommit || !req.transactionID) {
    // Failed to start a real transaction; refuse generically
    return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 401, headers })
  }

  try {
    // Pre-lookup within the transaction
    const userResult = await payload.find({
      collection: 'users',
      where: { email: { equals: normalised } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
      select: { role: true, disabled: true, testUser: true, email: true },
      req,
    })

    const user = userResult.docs[0]
    if (!user || !testLoginEligible(user)) {
      await killTransaction(req)
      return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 401, headers })
    }

    // Test seam: allow tests to mutate the user after the pre-check and before login
    if (hooks?.beforeLogin) {
      await hooks.beforeLogin(req, user.id)
    }

    // Perform the login inside the same transaction
    const loginResult = await payload.login({ collection: 'users', data: { email: normalised, password }, req })

    // Re-verify eligibility inside the transaction after login (before commit)
    if (!loginResult.user) {
      await killTransaction(req)
      return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 401, headers })
    }
    await assertTestLoginEligible(req, loginResult.user.id)

    // Test seam: runs while this transaction still holds the SELECT ... FOR UPDATE row
    // lock and before the separate-connection committed check. No-op when omitted, so
    // production behaviour is unchanged.
    if (hooks?.afterLogin) {
      await hooks.afterLogin(req, loginResult.user.id)
    }

    // Re-check the committed row on a separate connection before committing. Our tx holds
    // the row lock from Payload's write, so a concurrent change that committed before that
    // write is visible here and we refuse; a change that tries to commit afterwards blocks
    // on our lock until we commit and is then applied normally (next login is refused).
    await assertCommittedTestLoginEligible(payload, loginResult.user.id)

    // Commit the transaction; only then build and set the cookie
    await commitTransaction(req)

    const loggedInUser = loginResult.user as TestLoginUser
    if (!loginResult.token || !testLoginEligible(loggedInUser)) {
      // Should not happen after the in-transaction check, but defend anyway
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
  } catch {
    await killTransaction(req)
    // Never expose the error; always return generic 401
    return new Response(JSON.stringify({ error: 'האימייל או הסיסמה שגויים.' }), { status: 401, headers })
  }
}