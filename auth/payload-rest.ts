import config from '../payload.config'
import { REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT } from '@payloadcms/next/routes'
import { publicBootstrapAllowed } from '../staging/environment'
import { stripGoogleAdminCookies } from './google-admin-config'

export function learnerPayloadRequest(request: Request) {
  const headers = stripGoogleAdminCookies(request.headers)
  if (headers.get('cookie') === request.headers.get('cookie')) return request

  // Next's request wrapper is not always a branded Node Request instance.
  // Hand the constructor its URL and explicit fields, never the wrapper itself.
  const init: RequestInit & {duplex?: 'half'} = {
    method: request.method, headers, signal: request.signal,
  }
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null) {
    init.body = request.body
    init.duplex = 'half'
  }
  return new Request(request.url, init)
}

export function payloadRest(legacyLearnerAPI: boolean) {
  const wrap = (handler: ReturnType<typeof REST_GET>) =>
    async (request: Request, context: Parameters<ReturnType<typeof REST_GET>>[1]) => {
      const {slug} = await context.params
      if (!publicBootstrapAllowed(slug)) return new Response(null,{status:404})
      const scoped = legacyLearnerAPI ? learnerPayloadRequest(request) : request
      return handler(scoped,context)
    }
  return {
    GET:wrap(REST_GET(config)),POST:wrap(REST_POST(config)),DELETE:wrap(REST_DELETE(config)),
    OPTIONS:wrap(REST_OPTIONS(config)),PATCH:wrap(REST_PATCH(config)),PUT:wrap(REST_PUT(config)),
  }
}
