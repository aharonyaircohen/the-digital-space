import { APIError, type Endpoint, type PayloadRequest } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id'
import { readWebhookBody } from '../integrations/webhook-body'
import { planCopy, shiftDaysForFirstDate, type CopyableEmail } from './copy-set'
import { resolveEmailSend } from './worker'

const json = (body: object, status = 200) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}})
const forbidden = () => new APIError('אין הרשאה לפעולה זו.', 403, null, true)
const invalid = () => new APIError('הבקשה אינה תקינה.', 400, null, true)
const badCourse = () => new APIError('קורס המקור או קורס היעד אינו תקין.', 400, null, true)

const resolve: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  const id = learnerRecordId(url.searchParams.get('id') ?? '')
  const resolution = url.searchParams.get('resolution')
  const confirmation = url.searchParams.get('confirmNotDelivered')
  if (id === null || (resolution !== 'sent' && resolution !== 'resend') || (confirmation !== null && confirmation !== '1')) {
    throw invalid()
  }
  try {
    const status = await resolveEmailSend(req.payload.db.pool, id,
      {resolution, adminId: Number(req.user.id), confirmedNotDelivered: confirmation === '1'})
    return Response.json({status}, {status: status === 'confirmation_required' ? 409 : 200, headers: {'Cache-Control': 'no-store'}})
  } catch {
    return Response.json({status: 'unavailable'}, {status: 503, headers: {'Cache-Control': 'no-store'}})
  }
}

async function readCopyRequest(req: PayloadRequest) {
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  const {body, oversized} = await readWebhookBody(req)
  if (oversized) throw invalid()
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(body))
  } catch {
    throw invalid()
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid()
  return raw as Record<string, unknown>
}

async function courseId(req: PayloadRequest, value: unknown) {
  const id = typeof value === 'string' ? Number(value.trim()) : value
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) throw badCourse()
  try {
    await req.payload.findByID({collection: 'courses', id, depth: 0, overrideAccess: true})
  } catch {
    throw badCourse()
  }
  return id
}

// One server-side plan for both routes. Confirm never receives shifted dates from
// the client: it reads the current source and target and recomputes from the shift.
const copyCourseEmails = (confirm: boolean): Endpoint['handler'] => async req => {
  const body = await readCopyRequest(req)
  const sourceId = await courseId(req, body.sourceCourseId)
  const targetId = await courseId(req, body.targetCourseId)
  if (sourceId === targetId) throw badCourse()
  const source = (await req.payload.find({
    collection: 'course-emails', where: {course: {equals: sourceId}},
    depth: 0, pagination: false, sort: 'key', overrideAccess: true,
  })).docs as unknown as CopyableEmail[]
  const hasShift = body.shiftDays !== undefined && body.shiftDays !== null
  const hasDate = body.newFirstDate !== undefined && body.newFirstDate !== null
  if (hasShift === hasDate) throw invalid()
  let shiftDays: number
  if (hasShift) {
    const raw = body.shiftDays
    if (typeof raw === 'string' && !/^-?\d+$/.test(raw.trim())) throw invalid()
    const value = typeof raw === 'string' ? Number(raw.trim()) : raw
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw invalid()
    shiftDays = value
  } else {
    if (typeof body.newFirstDate !== 'string' || !body.newFirstDate.trim()) throw invalid()
    try {
      shiftDays = shiftDaysForFirstDate(source, body.newFirstDate)
    } catch (error) {
      throw new APIError(error instanceof Error ? error.message : 'אין בקורס המקור תאריך לחישוב מועד ראשון חדש.', 400, null, true)
    }
  }
  const keys = source.map(email => String(email.key))
  const existing = keys.length
    ? (await req.payload.find({
        collection: 'course-emails',
        where: {and: [{course: {equals: targetId}}, {key: {in: keys}}]},
        depth: 0, pagination: false, select: {key: true}, overrideAccess: true,
      })).docs.map(doc => String(doc.key))
    : []
  const plan = planCopy(source, targetId, existing, shiftDays)
  if (confirm) {
    for (const item of plan.created) {
      await req.payload.create({collection: 'course-emails', data: item.data as never, req})
    }
  }
  return json({created: plan.created, skipped: plan.skipped, shiftDays: plan.shiftDays})
}

export const copyCourseEmailsPreview: Endpoint['handler'] = copyCourseEmails(false)
export const copyCourseEmailsConfirm: Endpoint['handler'] = copyCourseEmails(true)

export const emailEndpoints: Endpoint[] = [
  {path: '/email-send-resolve', method: 'post', handler: resolve},
  {path: '/copy-course-emails-preview', method: 'post', handler: copyCourseEmailsPreview},
  {path: '/copy-course-emails', method: 'post', handler: copyCourseEmailsConfirm},
]
