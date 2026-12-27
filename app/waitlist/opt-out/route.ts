import {getPayload} from 'payload'
import config from '@payload-config'
import {sameOrigin} from '../../../offering/request'
import {linkSecret} from '../../../emails/config'
import {verifyOptOut,applyOptOut} from '../../../conversion/opt-out'
import {confirmResponse,invalidResponse,notFoundResponse,successResponse,errorResponse,unsubscribeHeaders} from '../../emails/unsubscribe/view'
// Plain rejection responses need the same action security policy as the shared HTML views.
function securedResponse(response: Response): Response {
 for (const name of ['Cache-Control', 'X-Robots-Tag', 'Referrer-Policy'] as const) {
  response.headers.set(name, unsubscribeHeaders[name])
 }
 return response
}
function verified(request:Request) {const secret=linkSecret();return secret?verifyOptOut(new URL(request.url).searchParams,secret):null}
export async function GET(request:Request) {
 if(!linkSecret())return securedResponse(notFoundResponse())
 if(!verified(request))return invalidResponse()
 const u=new URL(request.url);return confirmResponse(u.pathname+u.search)
}
export async function POST(request:Request) {
 if(!sameOrigin(request,new URL(request.url).origin))return securedResponse(new Response(null,{status:403}))
 if(!linkSecret())return securedResponse(notFoundResponse())
 const input=verified(request);if(!input)return invalidResponse()
 try {const payload=await getPayload({config});await applyOptOut(payload.db.pool,input);return successResponse()}catch{return errorResponse()}
}
