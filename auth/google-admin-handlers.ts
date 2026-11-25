import { timingSafeEqual } from 'node:crypto'
import type { JWTPayload } from 'jose'
import { googleAdminAttemptCookie, googleAdminCookie, verifiedOwnerSubject, type GoogleAdminConfig } from './google-admin-config'
import { adminAttemptLifetime, adminSessionLifetime } from './google-admin-store'
import { opaque, requestCookie } from './google-store'

type AdminStore = {
  isProvisioned(): Promise<boolean>
  start(browser: string, nonce: string, previous: string | null): Promise<void>
  exists(browser: string): Promise<boolean>
  consume(browser: string, nonce: string): Promise<{priorHash: string | null} | null>
  issue(priorHash: string | null, verifiedSubject: string): Promise<string | null>
  revoke(session: string | null): Promise<void>
}
const secure = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
const cookie = (name: string, value: string, age: number, sameSite: 'Lax' | 'None') =>
  `${name}=${value}; Path=/admin; Max-Age=${age}; Secure; HttpOnly; SameSite=${sameSite}`
const respond = (status: number, headers: Record<string,string> = {}) => new Response(null,{status,headers:{...secure,...headers}})

async function formBody(request: Request) {
  const stream = request.body?.getReader()
  if (!stream) throw new Error('Invalid body')
  let length=0
  const chunks=[]
  for (;;) {
    const item=await stream.read()
    if (item.done) break
    length+=item.value.length
    if (length>24*1024) { await stream.cancel(); throw new Error('Invalid body') }
    chunks.push(item.value)
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
}

export function buildGoogleAdminHandlers(deps: {
  config(): GoogleAdminConfig | null
  store(settings: GoogleAdminConfig): Promise<AdminStore>
  verify(credential: string, aud: string): Promise<JWTPayload>
  audit(outcome: 'denied' | 'signed_in' | 'signed_out'): void
}) {
  return {
    async attempt(request: Request) {
      const settings = deps.config()
      if (!settings) return respond(404)
      if (request.headers.get('origin') !== settings.origin) return respond(403)
      try {
        const db=await deps.store(settings)
        if (!(await db.isProvisioned())) return respond(503)
        const previous=requestCookie(request,googleAdminAttemptCookie)
        const browser=previous && /^[\w-]{43}$/.test(previous) ? previous : opaque()
        const nonce=opaque()
        await db.start(browser,nonce,requestCookie(request,googleAdminCookie))
        return Response.json({nonce},{headers:{...secure,'Set-Cookie':cookie(googleAdminAttemptCookie,browser,adminAttemptLifetime,'None')}})
      } catch { return respond(503) }
    },
    async callback(request: Request) {
      const settings=deps.config()
      if (!settings) return respond(404)
      const attemptExpired=cookie(googleAdminAttemptCookie,'',0,'None')
      const deny=()=>{
        deps.audit('denied')
        return respond(303,{Location:settings.origin+'/admin/login?notice=owner_denied','Set-Cookie':attemptExpired})
      }
      try {
        if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return deny()
        const form=await formBody(request)
        const csrf=requestCookie(request,'g_csrf_token')
        const submitted=form.get('g_csrf_token')
        const browser=requestCookie(request,googleAdminAttemptCookie)
        const credential=form.get('credential')
        if (!csrf || !submitted || !browser || !credential || csrf.length>512 || submitted.length>512 ||
            form.getAll('g_csrf_token').length!==1 || form.getAll('credential').length!==1) return deny()
        const a=Buffer.from(csrf), b=Buffer.from(submitted)
        if (a.length!==b.length || !timingSafeEqual(a,b)) return deny()
        const db=await deps.store(settings)
        if (!(await db.exists(browser))) return deny()
        const claims=await deps.verify(credential,settings.clientID)
        if (typeof claims.nonce!=='string') return deny()
        const attempt=await db.consume(browser,claims.nonce)
        const subject=verifiedOwnerSubject(claims,settings)
        if (!attempt || !subject) return deny()
        const session=await db.issue(attempt.priorHash,subject)
        if (!session) return deny()
        const headers=new Headers({...secure,Location:settings.origin+'/admin'})
        headers.append('Set-Cookie',attemptExpired)
        headers.append('Set-Cookie',cookie(googleAdminCookie,session,adminSessionLifetime,'Lax'))
        deps.audit('signed_in')
        return new Response(null,{status:303,headers})
      } catch { return deny() }
    },
    async logout(request: Request) {
      const settings=deps.config()
      if (!settings) return respond(404)
      if (request.headers.get('origin')!==settings.origin) return respond(403)
      try {
        await (await deps.store(settings)).revoke(requestCookie(request,googleAdminCookie))
        deps.audit('signed_out')
        return respond(204,{'Set-Cookie':cookie(googleAdminCookie,'',0,'Lax')})
      } catch { return respond(503) }
    },
  }
}
