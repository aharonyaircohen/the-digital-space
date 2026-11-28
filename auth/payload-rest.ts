import { requestId } from '../ops/log'
import { payloadRequestContext } from '../ops/payload-log'
import config from '../payload.config'
import { REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT } from '@payloadcms/next/routes'
import { appEnvironment, publicBootstrapAllowed } from '../staging/environment'
import { mediaDisposition } from './media-disposition'
import { blockedRecoveryMessage } from './user-access'

export function payloadRest() {
  const wrap = (handler: ReturnType<typeof REST_GET>) =>
    async (request: Request, context: Parameters<ReturnType<typeof REST_GET>>[1]) => {
      const {slug} = await context.params
      if (!publicBootstrapAllowed(slug)) return new Response(null, {status: 404})
      const response = await payloadRequestContext.run(requestId(request.headers), () => handler(request, context))
      if (appEnvironment() === 'production' && request.method === 'POST' && slug?.join('/') === 'users/forgot-password'
        && response.status === 404) {
        const body = await response.clone().json().catch(() => null)
        if (body?.errors?.[0]?.message === blockedRecoveryMessage) return Response.json({message: 'Success'})
      }
      if (request.method !== 'GET' || slug?.length !== 3 || slug[0] !== 'media' || slug[1] !== 'file'
        || ![200, 206, 304].includes(response.status)) return response
      const headers = new Headers(response.headers)
      headers.set('Content-Disposition', mediaDisposition(slug[2]))
      return new Response(response.body, {status: response.status, statusText: response.statusText, headers})
    }
  return {
    GET: wrap(REST_GET(config)), POST: wrap(REST_POST(config)), DELETE: wrap(REST_DELETE(config)),
    OPTIONS: wrap(REST_OPTIONS(config)), PATCH: wrap(REST_PATCH(config)), PUT: wrap(REST_PUT(config)),
  }
}
