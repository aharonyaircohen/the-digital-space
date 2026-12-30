import type {NextRequest} from 'next/server'
import {csrfCookie, gateCredentials, gateHost, sessionCookie, sessionSeconds} from './config.ts'
import {cookie, finalizeActiveGateResponse, gateDocument} from './response.ts'
import {GateLimiter, issueToken, safeNext, trustedPost, validToken, verifyPassword} from './security.ts'

const limiter = new GateLimiter()
const loginPath = '/_staging-gate/login'

class FormError extends Error {
  readonly status: number
  constructor(status: number) { super('Invalid gate form'); this.status = status }
}
async function boundedForm(request: Request) {
  if (!/^application\/x-www-form-urlencoded(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') || '')) throw new FormError(415)
  const reader = request.body?.getReader()
  if (!reader) throw new FormError(400)
  let length = 0
  const parts: Uint8Array[] = []
  try {
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 4096) { await reader.cancel(); throw new FormError(413) }
      parts.push(value)
    }
  } finally { reader.releaseLock() }
  let text: string
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(parts)) }
  catch { throw new FormError(400) }
  const form = new URLSearchParams(text)
  if (['password', 'csrf', 'next'].some(key => form.getAll(key).length > 1)) throw new FormError(400)
  return form
}

// Called only after gateIntent. No Payload/database imports on rejection paths.
export async function withStagingGate(request: NextRequest, application: () => Promise<Response>, attempts = limiter, rawPath = new URL(request.url).pathname) {
  let authenticated = false
  const response = await handle(request, async () => {authenticated = true; return application()}, attempts, rawPath)
  return finalizeActiveGateResponse(response, {pathname: rawPath, authenticated})
}
async function handle(request: NextRequest, application: () => Promise<Response>, attempts: GateLimiter, rawPath: string): Promise<Response> {
  const pathname = request.nextUrl.pathname
  const read = request.method === 'GET' || request.method === 'HEAD'
  const empty = (status: number) => new Response(null, {status})
  // Minimal health cannot expose app content even for an unexpected Host.
  if (pathname === '/healthz' && rawPath === '/healthz' && read) return new Response(request.method === 'HEAD' ? null : 'ok')
  if (request.headers.get('host') !== gateHost && request.headers.get('host') !== `${gateHost}:443`) return empty(421)
  if (pathname === '/favicon.ico' && rawPath === '/favicon.ico' && read) return empty(204)
  // Provider callbacks authenticate with their per-link secret, never a browser cookie.
  // Match the canonical raw path and the adapter's exact secret format only.
  if (request.method === 'POST' && rawPath === pathname && /^\/api\/webhooks\/grow-make\/[a-f0-9]{64}$/.test(rawPath)) return application()
  const credentials = gateCredentials()
  if (!credentials) return empty(503)
  const csrf = () => issueToken(credentials, 'preview-csrf')
  const document = async (next: string, status = 401, error = false) => gateDocument(await csrf(), next, status, error, request.method === 'HEAD')
  if (pathname === loginPath) {
    if (read) return document(safeNext(request.nextUrl.searchParams.getAll('next').length === 1 ? request.nextUrl.searchParams.get('next') : null))
    if (request.method !== 'POST') return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD, POST'}})
    if (!trustedPost(request.headers)) return empty(403)
    let form: URLSearchParams
    try { form = await boundedForm(request) }
    catch (error) { return empty(error instanceof FormError ? error.status : 400) }
    const token = form.get('csrf')
    if (!token || token !== request.cookies.get(csrfCookie)?.value || !await validToken(token, credentials, 'preview-csrf')) return empty(403)
    const next = safeNext(form.get('next'))
    const wait = attempts.attempt()
    if (wait) {
      const response = await document(next, 429, true)
      response.headers.set('Retry-After', String(wait))
      return response
    }
    let valid = false
    try { valid = await verifyPassword(form.get('password') || '', credentials) }
    finally { attempts.release() }
    if (!valid) return document(next, 401, true)
    const response = new Response(null, {status: 303, headers: {Location: next}})
    response.headers.append('Set-Cookie', cookie(sessionCookie, await issueToken(credentials, 'preview-access'), sessionSeconds))
    response.headers.append('Set-Cookie', cookie(csrfCookie, '', 0))
    return response
  }
  if (await validToken(request.cookies.get(sessionCookie)?.value, credentials, 'preview-access')) return application()
  const isDocument = read && request.headers.get('accept')?.includes('text/html')
    && !request.headers.has('rsc') && !request.headers.has('next-router-prefetch')
    && !pathname.startsWith('/_next/') && !pathname.startsWith('/api/') && !pathname.startsWith('/admin/api/')
  return isDocument ? document(safeNext(pathname + request.nextUrl.search)) : empty(401)
}
