import config from '@payload-config'
import { REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT } from '@payloadcms/next/routes'
export const GET = REST_GET(config)
import { renderBootstrapAllowed } from '../../../../staging/environment'
const payloadPost = REST_POST(config)
export const POST: typeof payloadPost = async (request, context) => {
  const { slug } = await context.params
  if (!renderBootstrapAllowed(slug)) return new Response(null, { status: 404 })
  return payloadPost(request, context)
}
export const DELETE = REST_DELETE(config)
export const PATCH = REST_PATCH(config)
export const PUT = REST_PUT(config)
export const OPTIONS = REST_OPTIONS(config)
