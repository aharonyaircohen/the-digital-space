import { NextResponse, type NextRequest } from 'next/server'
import { appEnvironment } from './staging/environment'
import { opsLog } from './ops/log'

const gated = ['/admin/create-first-user', '/courses/dmama-haya', '/learn/preview']

export function proxy(request: NextRequest) {
  const id = crypto.randomUUID()
  const headers = new Headers(request.headers)
  headers.set('x-request-id', id)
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
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
