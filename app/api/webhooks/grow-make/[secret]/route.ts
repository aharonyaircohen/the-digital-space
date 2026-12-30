import {growMakeIngressLimiter} from '../../../../../offering/grow-make-ingress'
import config from '@payload-config'
import {getPayload} from 'payload'
import {handleGrowMakeCallback} from '../../../../../offering/grow-make'
import {opsLog,requestId} from '../../../../../ops/log'

const reply = (status: number, result: string) => Response.json({status:result},{status,headers:{'Cache-Control':'no-store'}})

/** Bearer-secret callback for outstanding Grow/Make links; works even when new link creation is off. */
export async function POST(request: Request, context: {params:Promise<{secret:string}>}) {
  const retryAfter = growMakeIngressLimiter.attempt(request.headers)
  if (retryAfter) return Response.json({status:'rate_limited'}, {status:429, headers:{'Cache-Control':'no-store','Retry-After':String(retryAfter)}})
  const {secret} = await context.params
  const id = requestId(request.headers)
  try {
    const {db} = await getPayload({config})
    // The secret URL is never logged, stored or echoed.
    const result = await handleGrowMakeCallback(request, secret, db.pool)
    opsLog('grow_make_callback_' + result.result,id,result.status)
    return reply(result.status,result.result)
  } catch {
    opsLog('grow_make_callback_unavailable',id,503)
    return reply(503,'unavailable')
  }
}
