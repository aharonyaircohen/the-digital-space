import { APIError, type Endpoint } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id'
import { courseContent, lessonContent, systemViewer, visibilitySql } from '../content/visibility'
import { encodeStudentCsv } from '../students/csv'
import { normalizeDurationSeconds, normalizePositionSeconds, progressActions, progressTotals, type ProgressAction } from './domain'
import { normalizeCapturedAt } from './playback'
import { writeLessonDuration, writePlaybackPosition, writeProgress } from './postgres'

const privateHeaders = {'Cache-Control': 'no-store'}
const noAccess = () => new APIError('אין הרשאה לפעולה זו.', 403, null, true)
const bad = () => new APIError('בקשת ההתקדמות אינה תקינה.', 400, null, true)

const change: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'learner' || req.user.disabled) throw noAccess()
  const url = new URL(req.url!)
  // Next can canonicalize loopback requests to localhost internally while the
  // browser uses the incoming Host. Hosted deployments have an explicit origin.
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw noAccess()
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) throw bad()
  const reader = req.body.getReader()
  let text = ''
  let bytes = 0
  const decoder = new TextDecoder()
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > 2048) { await reader.cancel(); throw bad() }
    text += decoder.decode(chunk.value, {stream: true})
  }
  let data
  try { data = JSON.parse(text + decoder.decode()) } catch { throw bad() }
  const course = typeof data?.courseId === 'number' ? learnerRecordId(String(data.courseId)) : null
  const lesson = typeof data?.lessonId === 'number' ? learnerRecordId(String(data.lessonId)) : null
  if (course === null || lesson === null || !progressActions.includes(data.action)) throw bad()
  const updated = await writeProgress(req.payload.db.pool, req.user, course, lesson, data.action as ProgressAction)
  if (!updated) throw noAccess()
  return Response.json(updated, {headers: privateHeaders})
}

const position: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'learner' || req.user.disabled) throw noAccess()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw noAccess()
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) throw bad()
  const reader = req.body.getReader()
  let text = ''
  let bytes = 0
  const decoder = new TextDecoder()
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > 2048) { await reader.cancel(); throw bad() }
    text += decoder.decode(chunk.value, {stream: true})
  }
  let data
  try { data = JSON.parse(text + decoder.decode()) } catch { throw bad() }
  const course = typeof data?.courseId === 'number' ? learnerRecordId(String(data.courseId)) : null
  const lesson = typeof data?.lessonId === 'number' ? learnerRecordId(String(data.lessonId)) : null
  const seconds = normalizePositionSeconds(data?.positionSeconds)
  const capturedAt = normalizeCapturedAt(data?.capturedAt)
  if (course === null || lesson === null || seconds === null || capturedAt === null) throw bad()
  const updated = await writePlaybackPosition(req.payload.db.pool, req.user, course, lesson, seconds, capturedAt)
  if (!updated) throw noAccess()
  return Response.json(updated, {headers: privateHeaders})
}

const duration: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'learner' || req.user.disabled) throw noAccess()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw noAccess()
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) throw bad()
  const reader = req.body.getReader()
  let text = ''
  let bytes = 0
  const decoder = new TextDecoder()
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > 2048) { await reader.cancel(); throw bad() }
    text += decoder.decode(chunk.value, {stream: true})
  }
  let data
  try { data = JSON.parse(text + decoder.decode()) } catch { throw bad() }
  const course = typeof data?.courseId === 'number' ? learnerRecordId(String(data.courseId)) : null
  const lesson = typeof data?.lessonId === 'number' ? learnerRecordId(String(data.lessonId)) : null
  const seconds = normalizeDurationSeconds(data?.durationSeconds)
  if (course === null || lesson === null || seconds === null) throw bad()
  const updated = await writeLessonDuration(req.payload.db.pool, req.user, course, lesson, seconds)
  if (!updated) throw noAccess()
  return Response.json(updated, {headers: privateHeaders})
}

const report: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('You do not have permission to perform this action.', 403, null, true)
  const query = new URL(req.url!).searchParams
  const id = learnerRecordId(query.get('id') ?? '')
  const scope = query.get('scope')
  const page = Number(query.get('page') || 1)
  const exporting = query.get('export') === 'csv'
  if (id === null || (scope !== 'course' && scope !== 'learner') || !Number.isInteger(page) || page < 1 || page > 100000 ||
    (exporting && scope !== 'course')) throw new APIError('Invalid progress request.', 400, null, true)

  const scopeFilter = scope === 'course' ? 'c.id=$1 AND NOT u.test_user' : 'u.id=$1'
  const label = scope === 'course' ? "concat_ws(' · ',u.name,u.email)" : 'c.title'
  const parameters = [id, exporting ? null : 51, exporting ? 0 : (page - 1) * 50]
  const coursePublished = visibilitySql(courseContent, { alias: 'c', parameters }, systemViewer)
  const lessonReleased = visibilitySql(lessonContent, { alias: 'l', form: 'released', parameters }, systemViewer)
  const {rows} = await req.payload.db.pool.query(`WITH selected AS (
    SELECT e.user_id, e.course_id, ${label} AS label
    FROM enrollments e JOIN courses c ON c.id=e.course_id JOIN users u ON u.id=e.user_id
    WHERE e.revoked_at IS NULL AND u.role='learner' AND ${scopeFilter} AND ${coursePublished}
    ORDER BY label, e.user_id, e.course_id LIMIT $2 OFFSET $3
  )
  SELECT s.user_id, s.course_id, s.label, a.total, a.completed, a.last_activity
    FROM selected s CROSS JOIN LATERAL (
      SELECT count(*)::int AS total, count(*) FILTER (WHERE p.status='completed')::int AS completed,
        max(p.updated_at) AS last_activity
      FROM lessons l LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=s.user_id
      WHERE l.course_id=s.course_id AND ${lessonReleased}
    ) a ORDER BY s.label,s.user_id,s.course_id`, parameters)
  const mapped = rows.map(row => ({
    id: scope === 'course' ? row.user_id : row.course_id, label: row.label,
    ...progressTotals(row.completed, row.total), lastActivity: row.last_activity?.toISOString() ?? null,
  }))
  if (exporting) return new Response(encodeStudentCsv(['Learner', 'Completion', 'Lessons completed', 'Last activity'],
    mapped.map(row => [row.label, row.percent, row.completed, row.lastActivity])), {
    headers: {...privateHeaders, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="course-progress.csv"'},
  })
  return Response.json({rows: mapped.slice(0, 50), more: mapped.length > 50}, {headers: privateHeaders})
}

export const progressEndpoints: Endpoint[] = [
  {path: '/progress-action', method: 'post', handler: change},
  {path: '/progress-position', method: 'post', handler: position},
  {path: '/lesson-duration', method: 'post', handler: duration},
  {path: '/progress-report', method: 'get', handler: report},
]
