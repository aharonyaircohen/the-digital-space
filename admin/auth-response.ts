import type {payloadRest} from '../auth/payload-rest'

type Handler = ReturnType<typeof payloadRest>['GET']
const messages: Record<string, string> = {
  'האימייל או הסיסמה שגויים.': 'The email or password is incorrect.',
  'שחזור סיסמה אינו זמין לחשבון זה.': 'Password recovery is unavailable for this account.',
  'יש להזין שם ללומד': 'Enter a name for the learner.',
}

/** Explicit Admin route boundary. Public REST and learner errors keep their original copy. */
export function adminAuthResponse(handler: Handler): Handler {
  return async (request, context) => {
    const response = await handler(request, context)
    if (response.status < 400 || !response.headers.get('content-type')?.includes('application/json')) return response
    const body = await response.clone().json().catch(() => null)
    if (!Array.isArray(body?.errors)) return response
    let changed = false
    const errors = body.errors.map((error: {message?: unknown}) => {
      const message = typeof error.message === 'string' ? messages[error.message] : undefined
      if (!message) return error
      changed = true
      return {...error, message}
    })
    if (!changed) return response
    const headers = new Headers(response.headers)
    headers.delete('content-length')
    return new Response(JSON.stringify({...body, errors}), {status: response.status, statusText: response.statusText, headers})
  }
}
