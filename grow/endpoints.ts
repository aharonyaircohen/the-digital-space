import { APIError, type Endpoint } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id'
import { readWebhookBody } from '../integrations/webhook-body'
import { changeLearnerEmail, refundPayment } from './admin'
import { retryGrowPayment } from './intake'
import { growEmail, record } from './notification'
import { newGrowToken, growHash } from './token'

const json = (body: object, status = 200) => Response.json(body, {status,headers:{'Cache-Control':'no-store'}})

const handler: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('You do not have permission to perform this action.',403,null,true)
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  const pool = req.payload.db.pool
  if (req.method === 'GET') {
    const id = learnerRecordId(url.searchParams.get('id') ?? '')
    if (!id) return json({status:'invalid'},400)
    switch (url.searchParams.get('kind')) {
      case 'course': {
        const {rows:[row]} = await pool.query('SELECT grow_webhook_token_hash IS NOT NULL AS connected FROM courses WHERE id=$1',[id])
        return json({connected:row?.connected === true})
      }
      case 'learner': {
        const {rows:[row]} = await pool.query("SELECT google_subject IS NULL AS unbound FROM users WHERE id=$1 AND role='learner'",[id])
        return json({unbound:row?.unbound === true})
      }
      case 'payment': {
        const {rows:[row]} = await pool.query('SELECT course_id AS "courseId",user_id AS "userId",outcome,page_id AS "pageId",paid_at IS NOT NULL AS paid,refunded_at IS NOT NULL AS refunded FROM payments WHERE id=$1',[id])
        return json(row ?? {})
      }
      default: return json({status:'invalid'},400)
    }
  }
  if (req.headers.get('origin') !== origin) throw new APIError('You do not have permission to perform this action.',403,null,true)
  try {
    const {body: bytes, oversized} = await readWebhookBody(req)
    if (oversized) return json({status:'invalid'},413)
    const body = bytes && record(JSON.parse(new TextDecoder().decode(bytes)))
    const id = learnerRecordId(String(body?.id ?? ''))
    if (!body || !id) return json({status:'invalid'},400)
    switch (body.action) {
      case 'rotate': {
        const token = newGrowToken()
        const {rowCount} = await pool.query('UPDATE courses SET grow_webhook_token_hash=$2,updated_at=now() WHERE id=$1',[id,growHash(token)])
        return rowCount ? json({status:'updated',url:new URL('/api/webhooks/grow/'+token,origin).href}) : json({status:'unchanged'},404)
      }
      case 'retry': {
        const loginEmail = body.email ? growEmail(body.email) : undefined
        if (loginEmail === null) return json({status:'invalid'},400)
        const courseId = body.courseId ? learnerRecordId(String(body.courseId)) : undefined
        if (courseId === null) return json({status:'invalid'},400)
        return json({status:await retryGrowPayment(pool,id,{loginEmail,courseId})})
      }
      case 'pin': {
        const {rowCount} = await pool.query(`UPDATE courses c SET grow_page_id=p.page_id,updated_at=now()
          FROM payments p WHERE p.id=$1 AND p.course_id=c.id AND p.page_id IS NOT NULL AND p.paid_at IS NOT NULL`,[id])
        return json({status:rowCount ? 'updated' : 'unchanged'})
      }
      case 'refund': {
        if (body.revoke !== undefined && typeof body.revoke !== 'boolean') return json({status:'invalid'},400)
        return json({status:await refundPayment(pool,id,req.user.id,body.revoke === true) ? 'updated' : 'unchanged'})
      }
      case 'email': return json({status:await changeLearnerEmail(pool,id,req.user.id,body.email)})
      default: return json({status:'invalid'},400)
    }
  } catch (error) {
    return error instanceof SyntaxError ? json({status:'invalid'},400) : json({status:'unavailable'},503)
  }
}

export const growEndpoints: Endpoint[] = [
  {path:'/grow-admin',method:'get',handler}, {path:'/grow-admin',method:'post',handler},
]
