import {isAuthenticatedWorkerResponse, workerCacheControl, type WorkerResponseContext} from '../../pwa/worker-headers.ts'
import {randomBytes} from 'node:crypto'
import {csrfCookie, csrfSeconds} from './config.ts'
import {gateTokens} from './tokens.generated.ts'

export const gateResponseHeaders = {
  'x-robots-tag': 'noindex, nofollow',
  'cache-control': 'private, no-store, max-age=0',
  'cdn-cache-control': 'no-store',
  'surrogate-control': 'no-store',
}
export function gateVary(...values: string[]) {
  const entries = values.join(',').split(',').map(value => value.trim()).filter(Boolean)
  if (!entries.some(value => value.toLowerCase() === 'cookie')) entries.push('Cookie')
  return [...new Set(entries)].join(', ')
}

export function finalizeActiveGateResponse(response: Response, context?: WorkerResponseContext): Response {
  // Standard Response.redirect() has immutable headers; preserve its body/status
  // while obtaining mutable headers. NextResponse.next() keeps its routing hints.
  try { response.headers.set('X-Robots-Tag', 'noindex, nofollow') }
  catch { response = new Response(response.body, {status: response.status, statusText: response.statusText, headers: response.headers}) }
  for (const [name, value] of Object.entries(gateResponseHeaders)) response.headers.set(name, value)
  if (isAuthenticatedWorkerResponse(context, response.status, response.headers.get('Content-Type') || '')) response.headers.set('Cache-Control', workerCacheControl)
  response.headers.set('Vary', gateVary(response.headers.get('Vary') || ''))
  return response
}

export function cookie(name: string, value: string, seconds: number) {
  return `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`
}
export function escapeHTML(value: string) {
  return value.replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]!))
}

// Copy is reused verbatim from existing login/session UI. No new Hebrew copy.
export function gateDocument(csrf: string, next: string, status = 401, error = false, head = false) {
  const nonce = randomBytes(18).toString('base64')
  const html = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>כניסה</title><link rel="icon" href="data:,"><style nonce="${nonce}">${gateTokens}
*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px 16px;background:var(--night);color:var(--on-night);font-family:Arial,sans-serif}main{width:100%;max-width:420px;padding:32px 24px;border:1px solid var(--line);border-radius:20px;background:var(--night-2)}h1{font-family:Georgia,serif;font-size:32px;margin:0 0 24px}label{display:block;margin-bottom:8px}input,button{width:100%;min-height:48px;font:inherit;font-size:16px;border-radius:10px}input{border:1px solid var(--control-border);background:var(--night);color:var(--on-night);padding:12px;direction:ltr}button{margin-top:20px;border:0;background:var(--gold);color:var(--on-gold);font-weight:700;cursor:pointer}input:focus-visible,button:focus-visible{outline:3px solid var(--amethyst);outline-offset:3px}[role=alert]{line-height:1.6;border-inline-start:3px solid var(--amethyst);padding-inline-start:12px}
</style></head><body><main><h1>כניסה</h1><form action="/_staging-gate/login" method="post"><input type="hidden" name="csrf" value="${escapeHTML(csrf)}"><input type="hidden" name="next" value="${escapeHTML(next)}"><label for="gate-password">סיסמה</label><input id="gate-password" name="password" type="password" autocomplete="current-password" required maxlength="1024">${error ? '<p role="alert">לא ניתן להתחבר כרגע. כדאי לנסות שוב.</p>' : ''}<button type="submit">כניסה</button></form></main></body></html>`
  return new Response(head ? null : html, {status, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    // no-referrer makes native form POST Origin opaque (null) in Chromium.
    // strict-origin retains exact Origin CSRF checks without disclosing URL paths.
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin',
    'Set-Cookie': cookie(csrfCookie, csrf, csrfSeconds),
  }})
}
