import {gateIntent} from './staging/gate/config'
import {legacyOffering} from './landing/lifecycle'
import { NextResponse, type NextRequest } from 'next/server'
import { appEnvironment } from './staging/environment'
import { opsLog } from './ops/log'
import { canonicalRedirect } from './staging/canonical-redirect'
import { legacyCourseRedirect } from './staging/legacy-course-redirect'
import { consentPath, isRegistrationOpen } from './landing/site'
import { isScreeningEnabled, screeningPath } from './landing/screening-config'

const gated = ['/admin/create-first-user', '/learn/preview']

export async function proxy(request: NextRequest) {
  if (!gateIntent()) return applicationProxy(request)
  const {withStagingGate} = await import('./staging/gate/handler')
  return withStagingGate(request, () => applicationProxy(request))
}

async function applicationProxy(request: NextRequest) {
  const redirect = canonicalRedirect(request.headers.get('host'), request.nextUrl)
  if (redirect) return redirect
  const courseRedirect = legacyCourseRedirect(request.nextUrl)
  if (courseRedirect) return courseRedirect
  if (/^\/(?:_next\/static|_next\/image|favicon\.ico)/.test(request.nextUrl.pathname)) return NextResponse.next()

  const id = crypto.randomUUID()
  const headers = new Headers(request.headers)
  headers.set('x-request-id', id)

  // The consent page only redirects with 307, so the exact 303 gate lives here.
  // Registration being closed keeps priority and skips screening entirely.
  const consentRead = request.nextUrl.pathname === consentPath
    && (request.method === 'GET' || request.method === 'HEAD')
  if (consentRead && isRegistrationOpen() && isScreeningEnabled() && !await legacyOffering()) {
    const { verifyScreeningAccess } = await import('./landing/screening-access')
    if (!(await verifyScreeningAccess(request))) {
      const response = NextResponse.redirect(new URL(screeningPath, request.nextUrl), 303)
      response.headers.set('Cache-Control', 'no-store')
      response.headers.set('x-request-id', id)
      opsLog('http_request', id, 303)
      return response
    }
  }

  const blocked = appEnvironment() === 'production' && gated.some(path => {
    const incoming = request.nextUrl.pathname
    return incoming === path || (path === '/learn/preview' && incoming.startsWith(path + '/'))
  })
  const response = blocked ? new NextResponse(null, {status: 404}) : NextResponse.next({request: {headers}})
  response.headers.set('x-request-id', id)
  opsLog('http_request', id, blocked ? 404 : undefined)
  return response
}

export const config = {
  matcher: ['/:path*'],
}
