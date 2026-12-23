import {emailsAdminMessage} from './admin-copy.ts'
import { APIError, commitTransaction, initTransaction, killTransaction, type Endpoint, type PayloadRequest } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id.ts'
import { readWebhookBody } from '../integrations/webhook-body.ts'
import { hashCopyPlan, isFullyCopied, planCopy, shiftDaysForFirstDate,
  type CopyableEmail, type PlannedEmail } from './copy-set.ts'
import { readTestSendConfig, sendTestEmail, testSendProvider, testSendStore } from './test-send.ts'
import { prepareCourseEmailPreviews, type PreviewTemplate } from './dry-run.ts'
import { masaCourseSlug } from './masa-cycle2.ts'
import { resolveEmailSend } from './worker.ts'

type LessonInfo = {id: number; course: number; state: string | null; publishAt: string | null}

const json = (body: object, status = 200) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}})
const forbidden = () => new APIError('You do not have permission to perform this action.', 403, null, true)
const invalid = () => new APIError('Invalid request.', 400, null, true)
const badCourse = () => new APIError('Invalid source or target course.', 400, null, true)
const stalePlan = () => new APIError('The data changed. Run the preview again.', 409, null, true)
const invalidDates = () => new APIError('Cannot confirm: some dates are invalid after shifting.', 400, null, true)
const hashPattern = /^[a-f0-9]{64}$/
const headers = {'Cache-Control': 'no-store'}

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
    return Response.json({status}, {status: status === 'confirmation_required' ? 409 : 200, headers})
  } catch {
    return Response.json({status: 'unavailable'}, {status: 503, headers})
  }
}

async function readTestSendBody(req: Parameters<Endpoint['handler']>[0]) {
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) throw invalid()
  const reader = req.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    size += chunk.value.byteLength
    if (size > 4096) { await reader.cancel(); throw invalid() }
    text += decoder.decode(chunk.value, {stream: true})
  }
  try { return JSON.parse(text + decoder.decode()) } catch { throw invalid() }
}

const testSend: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  const config = readTestSendConfig()
  if (!config.enabled) return Response.json({message: 'Not found.'}, {status: 404, headers})
  const body = await readTestSendBody(req)
  const id = typeof body?.id === 'number' || typeof body?.id === 'string' ? learnerRecordId(String(body.id)) : null
  const to = typeof body?.to === 'string' ? body.to : ''
  if (id === null || !to) throw invalid()
  let provider
  try { provider = testSendProvider() } catch {
    return Response.json({message: 'Test sending is not configured.'}, {status: 503, headers})
  }
  try {
    const result = await sendTestEmail({
      config, store: testSendStore(req.payload.db.pool), provider,
      input: {templateId: id, to, admin: {id: Number(req.user.id), email: String(req.user.email ?? ''), name: typeof req.user.name === 'string' ? req.user.name : null}},
    })
    return Response.json(
      result.status === 200 ? {message: emailsAdminMessage(result.message), providerMessageId: result.providerMessageId} : {message: emailsAdminMessage(result.message)},
      {status: result.status, headers},
    )
  } catch {
    return Response.json({message: 'Could not send right now.'}, {status: 503, headers})
  }
}

type PreviewCourse = {id: number; title: string; slug: string | null; surveyClosingEnabled: boolean | null}

// Read-only course lookup. A missing course is not an error in itself: staging has no
// masa course yet. The caller decides whether that missing course may use masa seed.
async function previewCourse(req: PayloadRequest, id: number | null, slug: string | null): Promise<PreviewCourse | null> {
  if (id !== null) {
    try {
      const course = await req.payload.findByID({collection: 'courses', id, depth: 0, overrideAccess: true, req})
      return {id: Number(course.id), title: String(course.title ?? ''), slug: typeof course.slug === 'string' ? course.slug : null,
        surveyClosingEnabled: course.surveyClosingEnabled === true}
    } catch {
      return null
    }
  }
  if (slug) {
    const {docs} = await req.payload.find({
      req, collection: 'courses', where: {slug: {equals: slug}},
      limit: 1, depth: 0, overrideAccess: true, select: {id: true, title: true, slug: true, surveyClosingEnabled: true},
    })
    const course = docs[0]
    if (!course) return null
    return {id: Number(course.id), title: String(course.title ?? ''), slug: typeof course.slug === 'string' ? course.slug : null,
      surveyClosingEnabled: course.surveyClosingEnabled === true}
  }
  return null
}

// Copy-approval preview: renders every course email with synthetic data, including drafts.
// It never imports a provider and never writes: no sends, audit rows, templates or enrollments.
const courseEmailPreview: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  // GET pattern (as in suppression-endpoints.ts): same-origin fetch() may omit Origin;
  // when it is present it must still match the portal origin.
  const headerOrigin = req.headers.get('origin')
  if (headerOrigin !== null && headerOrigin !== origin) throw forbidden()
  const rawId = url.searchParams.get('courseId')
  const requestedId = rawId === null ? null : Number(rawId.trim())
  const slug = url.searchParams.get('course') ?? url.searchParams.get('courseSlug')
  const lookupSlug = slug ?? (rawId === null ? masaCourseSlug : null)
  const validId = requestedId !== null && Number.isSafeInteger(requestedId) && requestedId > 0 ? requestedId : null
  const course = validId !== null || lookupSlug ? await previewCourse(req, validId, lookupSlug) : null
  let templates: PreviewTemplate[] = []
  if (course) {
    templates = (await req.payload.find({
      req, collection: 'course-emails', where: {course: {equals: course.id}},
      depth: 0, pagination: false, sort: 'sendAt', overrideAccess: true,
      select: {id: true, key: true, title: true, trigger: true, sendAt: true, sendUntil: true,
        subject: true, body: true, ctaLabel: true, ctaUrl: true, status: true, requiresLesson: true},
    })).docs as unknown as PreviewTemplate[]
    // Seed copy belongs to masa only. A found course without templates must never
    // render masa's subjects under that course's id and title, even when its slug is missing.
    if (!templates.length && course.slug !== masaCourseSlug) {
      return json({status: 404, message: 'No email templates to preview for this course.', previews: []}, 404)
    }
  } else if (rawId !== null || (slug && slug !== masaCourseSlug)) {
    // Only an explicitly identified masa preview may use the seed copy when no course
    // exists: its slug, or the no-id/no-slug default. A supplied id that names no course
    // must 404 even with a title, instead of rendering masa emails under that id.
    return json({status: 404, message: 'No email templates to preview for this course.', previews: []}, 404)
  }
  let lessons: readonly LessonInfo[] | null = null
  if (course) {
    const {docs} = await req.payload.find({
      req, collection: 'lessons', where: {course: {equals: course.id}}, depth: 0, pagination: false, overrideAccess: true,
      select: {id: true, course: true, state: true, publishAt: true},
    })
    lessons = docs.map(l => {
      const courseId = l.course && typeof l.course === 'object' ? (l.course as {id: number}).id : (l.course ?? 0)
      return {id: l.id, course: courseId, state: l.state, publishAt: l.publishAt}
    }) as readonly LessonInfo[]
  }
  // Pass each template's requiresLesson and the course's lessons to the preview gate
  const templatesWithRequires = templates.map((t: PreviewTemplate) => ({
    ...t,
    requiresLesson: t.requiresLesson,
  }))
  const result = prepareCourseEmailPreviews({
    origin: url.searchParams.get('origin'),
    courseId: course?.id ?? validId ?? requestedId ?? 1,
    courseTitle: url.searchParams.get('courseTitle') ?? course?.title ?? undefined,
    courseSlug: slug ?? course?.slug ?? lookupSlug,
    templates: templatesWithRequires,
    lessons,
    surveyClosingEnabled: course?.surveyClosingEnabled ?? null,
  }, process.env)
  return Response.json({...result, ...('message' in result ? {message: emailsAdminMessage(result.message)} : {}), ...('previews' in result ? {previews: result.previews.map(preview => ({...preview, heldReason: preview.heldReason ? emailsAdminMessage(preview.heldReason) : null}))} : {})}, {status: result.status, headers})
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
    await req.payload.findByID({collection: 'courses', id, depth: 0, overrideAccess: true, req})
  } catch {
    throw badCourse()
  }
  return id
}

// Every read in a confirm shares the request's transaction with every create.
const sourceEmails = async (req: PayloadRequest, sourceId: number) =>
  (await req.payload.find({
    req, collection: 'course-emails', where: {course: {equals: sourceId}},
    depth: 0, pagination: false, sort: 'key', overrideAccess: true,
    select: {id: true, updatedAt: true, key: true, title: true, trigger: true, subject: true,
      body: true, ctaLabel: true, ctaUrl: true, sendAt: true, sendUntil: true, notBefore: true, status: true},
  })).docs as unknown as CopyableEmail[]

// Full rows, not just keys: a replay or a unique collision must compare content.
const targetEmails = async (req: PayloadRequest, targetId: number, keys: readonly string[]): Promise<CopyableEmail[]> => keys.length
  ? (await req.payload.find({
      req, collection: 'course-emails',
      where: {and: [{course: {equals: targetId}}, {key: {in: [...keys]}}]},
      depth: 0, pagination: false,
      select: {key: true, title: true, trigger: true, subject: true, body: true,
        ctaLabel: true, ctaUrl: true, sendAt: true, sendUntil: true, notBefore: true, status: true},
      overrideAccess: true,
    })).docs as unknown as CopyableEmail[]
  : []

// A concurrent double-click loses the race on course_key_idx. That is a normal
// skip, not a conflict: the losing confirm rolls back and re-reads the target.
function isUniqueViolation(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== 'object' || depth > 4) return false
  const value = error as {
    cause?: unknown; code?: unknown; constraint?: unknown; errors?: unknown
    message?: unknown; data?: unknown; path?: unknown
  }
  if (value.code === '23505' || value.code === 'SQLITE_CONSTRAINT_UNIQUE') return true
  const details = `${String(value.constraint ?? '')} ${String(value.message ?? '')} ${String(value.path ?? '')}`
  if (details.includes('course_key_idx') && /duplicate key|unique/i.test(details)) return true
  // Payload turns 23505 on (course, key) into a ValidationError that names those fields.
  if (/course_id,\s*key|course,\s*key/.test(details) && /unique|ייחודי|אינו תקין/i.test(details)) return true
  if (Array.isArray(value.errors) && value.errors.some(item => isUniqueViolation(item, depth + 1))) return true
  if (value.data && value.data !== error && isUniqueViolation(value.data, depth + 1)) return true
  return isUniqueViolation(value.cause, depth + 1)
}

const readKeys = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.some(key => typeof key !== 'string' || !key)) return null
  const keys = value as string[]
  return new Set(keys).size === keys.length ? keys : null
}

// Set comparison: the admin may send the preview's keys in any order.
const sameKeys = (submitted: readonly string[], planned: readonly string[]) => {
  const expected = new Set(planned.map(String))
  return submitted.length === expected.size && submitted.every(key => expected.has(key))
}

// One server-side plan for both routes. Confirm never receives shifted dates from
// the client: it reads the current source, rebuilds the plan from the submitted
// skip list, and checks both key lists and the digest the admin saw in preview.
const copyCourseEmails = (confirm: boolean): Endpoint['handler'] => async req => {
  const body = await readCopyRequest(req)
  let submitted: {hash: string; createdKeys: string[]; skippedKeys: string[]} | null = null
  if (confirm) {
    const hash = body.planHash
    if (typeof hash !== 'string' || !hashPattern.test(hash)) throw invalid()
    const createdKeys = readKeys(body.createdKeys)
    const skippedKeys = readKeys(body.skippedKeys)
    if (!createdKeys || !skippedKeys) throw invalid()
    submitted = {hash, createdKeys, skippedKeys}
  }
  const hasShift = body.shiftDays !== undefined && body.shiftDays !== null
  const hasDate = body.newFirstDate !== undefined && body.newFirstDate !== null
  if (hasShift === hasDate) throw invalid()
  let requestedShift = 0
  if (hasShift) {
    const raw = body.shiftDays
    if (typeof raw === 'string' && !/^-?\d+$/.test(raw.trim())) throw invalid()
    const value = typeof raw === 'string' ? Number(raw.trim()) : raw
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw invalid()
    requestedShift = value
  } else if (typeof body.newFirstDate !== 'string' || !body.newFirstDate.trim()) {
    throw invalid()
  }
  const shouldCommit = confirm ? await initTransaction(req) : false
  let sourceId = 0
  let targetId = 0
  let source: CopyableEmail[] = []
  let shiftDays = requestedShift
  let plannedCreated: PlannedEmail[] = []
  try {
    sourceId = await courseId(req, body.sourceCourseId)
    targetId = await courseId(req, body.targetCourseId)
    if (sourceId === targetId) throw badCourse()
    source = await sourceEmails(req, sourceId)
    if (!hasShift) {
      try {
        shiftDays = shiftDaysForFirstDate(source, body.newFirstDate as string)
      } catch (error) {
        throw new APIError(error instanceof Error ? emailsAdminMessage(error.message) : 'The source course has no date for calculating a new first send date.', 400, null, true)
      }
    }
    const targetRows = await targetEmails(req, targetId, source.map(email => String(email.key)))
    const existing = targetRows.map(email => String(email.key))
    const plan = planCopy(source, targetId, existing, shiftDays)
    plannedCreated = plan.created
    const currentHash = hashCopyPlan(plan, source, targetId)
    if (submitted) {
      // The confirmed plan is rebuilt from the submitted skip list, never from the
      // current target: an exact-match skip stays skipped even after a replay.
      const submittedPlan = planCopy(source, targetId, submitted.skippedKeys, shiftDays)
      if (!sameKeys(submitted.createdKeys, submittedPlan.created.map(item => item.key))
        || !sameKeys(submitted.skippedKeys, submittedPlan.skipped.map(item => item.key))
        || hashCopyPlan(submittedPlan, source, targetId) !== submitted.hash) throw stalePlan()
      if (isFullyCopied(submittedPlan.created, targetRows)) {
        if (shouldCommit) await commitTransaction(req)
        return json({created: [], skipped: plan.skipped, shiftDays: plan.shiftDays,
          planHash: submitted.hash, note: 'Already copied'})
      }
      if (currentHash !== submitted.hash) throw stalePlan()
      if (submittedPlan.created.some(item => item.error)) throw invalidDates()
      plannedCreated = submittedPlan.created
      for (const item of submittedPlan.created) {
        await req.payload.create({collection: 'course-emails', data: item.data as never, req})
      }
    }
    if (shouldCommit) await commitTransaction(req)
    return json({created: plan.created.map(row => ({...row, error: row.error ? emailsAdminMessage(row.error) : row.error})), skipped: plan.skipped, shiftDays: plan.shiftDays, planHash: currentHash})
  } catch (error) {
    // Rolls back every insert of this confirm, including one that failed mid-loop.
    await killTransaction(req)
    if (confirm && isUniqueViolation(error)) {
      const rows = await targetEmails(req, targetId, plannedCreated.map(item => item.key))
      // A partial target is a real conflict. Never report rolled-back drafts as created.
      if (!isFullyCopied(plannedCreated, rows)) throw stalePlan()
      return json({created: [], skipped: plannedCreated.map(item => ({key: item.key, title: item.title})),
        shiftDays, planHash: submitted?.hash ?? '', note: 'Already copied'})
    }
    throw error
  }
}

export const copyCourseEmailsPreview: Endpoint['handler'] = copyCourseEmails(false)
export const copyCourseEmailsConfirm: Endpoint['handler'] = copyCourseEmails(true)

export const emailEndpoints: Endpoint[] = [
  {path: '/email-send-resolve', method: 'post', handler: resolve},
  {path: '/email-test-send', method: 'post', handler: testSend},
  {path: '/email-course-preview', method: 'get', handler: courseEmailPreview},
  {path: '/copy-course-emails-preview', method: 'post', handler: copyCourseEmailsPreview},
  {path: '/copy-course-emails', method: 'post', handler: copyCourseEmailsConfirm},
]
