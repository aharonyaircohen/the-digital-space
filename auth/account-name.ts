import type { Payload } from 'payload'
import { accountCopy } from '../app/(learner)/_components/account-copy'
import { validateDisplayName, type DisplayNameErrorCode } from '../app/(learner)/_components/account-name-validation'

/**
 * Dedicated learner self-service display-name write.
 *
 * Auth comes from the request/session only (payload.auth with the request
 * headers, exactly like readLearnerAuth in learner-data.ts). The JSON body may
 * contain ONLY `name`; an id/role/email field is rejected, so the endpoint can
 * never target another user. The users collection's admin-only update access is
 * untouched: this one route writes only the authenticated learner's own name
 * with overrideAccess: true. Both seams exist so the handler can be executed in
 * node --test with a fake payload/session instead of regex-only assertions.
 */

type AuthUser = { id: number | string; role?: string | null; disabled?: boolean | null }

export type AccountNameAuthResult = { user?: AuthUser | null }
export type AccountNameUpdateArgs = {
  collection: 'users'
  id: number | string
  data: { name: string }
  overrideAccess: true
  depth: 0
}
export type AccountNameDeps = {
  auth?: (payload: Payload, headers: Headers) => Promise<AccountNameAuthResult>
  update?: (payload: Payload, args: AccountNameUpdateArgs) => Promise<unknown>
}

function json(data: Record<string, unknown>, status: number): Response {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

function errorFor(code: DisplayNameErrorCode): string {
  return accountCopy.nameEdit.errors[code]
}

export async function handleAccountNameUpdate(
  payload: Payload,
  request: Request,
  deps: AccountNameDeps = {},
): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ error: accountCopy.nameEdit.genericError }, 405)
  }

  // Same CSRF contract as auth/test-login.ts and the admin endpoints in
  // auth/user-access.ts: exact Origin match, and a missing Origin is rejected.
  const origin = request.headers.get('origin')
  const expectedOrigin = payload.config.serverURL || new URL(request.url).origin
  if (!origin || origin !== expectedOrigin) {
    return json({ error: accountCopy.nameEdit.genericError }, 403)
  }

  // Auth before body parsing and before any write. Never read identity from JSON.
  const auth = deps.auth ?? ((p: Payload, headers: Headers) => {
    const reader = p.auth as unknown as (req: { headers: Headers }) => Promise<AccountNameAuthResult>
    return reader({ headers })
  })
  let user: AuthUser | null | undefined
  try {
    const authResult = await auth(payload, request.headers)
    user = authResult.user
  } catch {
    return json({ error: accountCopy.nameEdit.genericError }, 401)
  }
  if (!user) return json({ error: accountCopy.nameEdit.genericError }, 401)
  if (user.role !== 'learner' || user.disabled === true) {
    // An admin session and a disabled learner cannot use this endpoint at all.
    return json({ error: accountCopy.nameEdit.genericError }, 403)
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ error: accountCopy.nameEdit.genericError }, 400)
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: accountCopy.nameEdit.genericError }, 400)
  }
  const record = body as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== 1 || keys[0] !== 'name') {
    // Extra fields (email, id, role, ...) are always refused, never spread.
    return json({ error: accountCopy.nameEdit.genericError }, 400)
  }

  const validated = validateDisplayName(record.name)
  if (!validated.ok) {
    return json({ error: errorFor(validated.code), code: validated.code }, 400)
  }

  const args: AccountNameUpdateArgs = {
    collection: 'users',
    id: user.id,
    data: { name: validated.value },
    overrideAccess: true,
    depth: 0,
  }
  const update = deps.update ?? ((p: Payload, options: AccountNameUpdateArgs) => {
    const writer = p.update as unknown as (options: AccountNameUpdateArgs) => Promise<unknown>
    return writer(options)
  })
  try {
    await update(payload, args)
  } catch {
    // Never log the error or echo database details/PII to the client.
    return json({ error: accountCopy.nameEdit.genericError }, 500)
  }

  return json({ ok: true }, 200)
}
