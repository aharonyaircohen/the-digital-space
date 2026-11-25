import config from '../payload.config'
import { REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT } from '@payloadcms/next/routes'
import { renderBootstrapAllowed } from '../staging/environment'
import { stripGoogleAdminCookies } from './google-admin-config'

export function payloadRest(legacyLearnerAPI: boolean) {
  const wrap = (handler: ReturnType<typeof REST_GET>) =>
    async (request: Request, context: Parameters<ReturnType<typeof REST_GET>>[1]) => {
      const {slug} = await context.params
      if (!renderBootstrapAllowed(slug)) return new Response(null,{status:404})
      const scoped = legacyLearnerAPI ? new Request(request,{headers:stripGoogleAdminCookies(request.headers)}) : request
      return handler(scoped,context)
    }
  return {
    GET:wrap(REST_GET(config)),POST:wrap(REST_POST(config)),DELETE:wrap(REST_DELETE(config)),
    OPTIONS:wrap(REST_OPTIONS(config)),PATCH:wrap(REST_PATCH(config)),PUT:wrap(REST_PUT(config)),
  }
}
