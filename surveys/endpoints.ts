import {phase3Endpoints} from './phase3-endpoints'
import { APIError, type Endpoint } from 'payload'
import { learnerRecordId } from '../app/(learner)/_components/learner-record-id'
import { encodeStudentCsv } from '../students/csv'
import { pairQuestions, surveyLearner, surveyReport, validStage, type ReportRow } from './domain'
import { readSurveyReport, submitSurvey } from './postgres'

const headers = {'Cache-Control': 'no-store'}
const forbidden = () => new APIError('אין הרשאה לפעולה זו.', 403, null, true)
const invalid = () => new APIError('בקשת הסקר אינה תקינה.', 400, null, true)

const submit: Endpoint['handler'] = async req => {
  if (!req.user || !surveyLearner(req.user)) throw forbidden()
  const url = new URL(req.url!)
  const origin = req.payload.config.serverURL || `${url.protocol}//${req.headers.get('host') ?? url.host}`
  if (req.headers.get('origin') !== origin) throw forbidden()
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) throw invalid()
  const reader = req.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    size += chunk.value.byteLength
    if (size > 256 * 1024) { await reader.cancel(); throw invalid() }
    text += decoder.decode(chunk.value, {stream: true})
  }
  let body
  try { body = JSON.parse(text + decoder.decode()) } catch { throw invalid() }
  const id = typeof body?.courseId === 'number' ? learnerRecordId(String(body.courseId)) : null
  if (id === null || !validStage(body.stage)) throw invalid()
  const outcome = await submitSurvey(req.payload.db.pool, req.user, id, body.stage, {
    skip: body.skip === true, answers: body.answers, version: body.version,
  })
  if (outcome === 'forbidden') throw forbidden()
  if (outcome === 'invalid') throw invalid()
  return Response.json({outcome}, {status: outcome === 'stale' ? 409 : 200, headers})
}

const report: Endpoint['handler'] = async req => {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('You do not have permission to perform this action.', 403, null, true)
  const params = new URL(req.url!).searchParams
  const id = learnerRecordId(params.get('id') ?? '')
  if (id === null) throw new APIError('Invalid survey request.', 400, null, true)
  const data = await readSurveyReport(req.payload.db.pool, id)
  if (!data) throw new APIError('Course not found.', 404, null, true)
  const {beforeQuestions, afterQuestions, rows, locked} = data
  if (params.get('export') === 'csv') {
    const {pairs, beforeOnly, afterOnly} = pairQuestions(beforeQuestions, afterQuestions)
    const columns = ['Name', 'Email']
    const accessors: ((row: ReportRow) => unknown)[] = []
    for (const pair of pairs) {
      const question = beforeQuestions[pair.beforeIndex]
      columns.push(`Before: ${question.label}`, `After: ${question.label}`)
      accessors.push(row => row.before?.[pair.beforeIndex], row => row.after?.[pair.afterIndex])
      if (question.kind === 'scale') {
        columns.push(`Change: ${question.label}`)
        accessors.push(row => {
          const a = row.before?.[pair.beforeIndex]
          const b = row.after?.[pair.afterIndex]
          return typeof a === 'number' && typeof b === 'number' ? b - a : null
        })
      }
    }
    for (const index of beforeOnly) {
      columns.push(`Before: ${beforeQuestions[index].label}`)
      accessors.push(row => row.before?.[index])
    }
    for (const index of afterOnly) {
      columns.push(`After: ${afterQuestions[index].label}`)
      accessors.push(row => row.after?.[index])
    }
    const values = rows.map(row => [row.name, row.email, ...accessors.map(read => read(row))])
    return new Response(encodeStudentCsv(columns, values), {
      headers: {...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="course-survey.csv"'},
    })
  }
  return Response.json({locked, ...surveyReport(beforeQuestions, rows, afterQuestions)}, {headers})
}

export const surveyEndpoints: Endpoint[] = [
  ...phase3Endpoints,
  {path: '/survey-submit', method: 'post', handler: submit},
  {path: '/survey-report', method: 'get', handler: report},
]
