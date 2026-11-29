import config from '@payload-config'
import { getPayload } from 'payload'
import { readGrowConfig } from '../../../../../grow/config'
import { growCourseByToken, intakeGrow } from '../../../../../grow/intake'
import { validGrowToken } from '../../../../../grow/token'
import { readWebhookBody } from '../../../../../integrations/webhook-body'
import { opsLog, requestId } from '../../../../../ops/log'

const reply = (status: number, result: string) => Response.json({status:result},{status,headers:{'Cache-Control':'no-store'}})

export async function POST(request: Request, {params}: {params:Promise<{token:string}>}) {
  const {token} = await params
  const id = requestId(request.headers)
  if (!readGrowConfig().enabled || !validGrowToken(token)) return reply(404,'not_found')
  try {
    const {db} = await getPayload({config})
    if (await growCourseByToken(db.pool,token) === null) return reply(404,'not_found')
    const {body,oversized} = await readWebhookBody(request)
    const result = await intakeGrow(db.pool,token,body,request.headers.get('content-type') ?? '',oversized)
    const status = result === 'not_found' ? 404 : 200
    opsLog('grow_webhook_' + result,id,status)
    return reply(status,result)
  } catch {
    // Do not emit provider exceptions, request URLs or payer data.
    opsLog('grow_webhook_unavailable',id,503)
    return reply(503,'unavailable')
  }
}
