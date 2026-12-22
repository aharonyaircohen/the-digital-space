import {studentsAdminMessage} from './admin-copy.ts'
import { APIError, type Endpoint, type PayloadRequest } from 'payload'
import { csvByteLimit, csvFields, encodeStudentCsv, studentCsvRows, type CsvMapping } from './csv'
import { createEnrollStudent, StudentInputError, validCourseId, type StudentInput } from './enroll'
import { studentRepository } from './postgres'
import { inspectSmoove, smooveRows } from './smoove'
import { inTransaction } from '../database/transaction'

const route = '/students'
const privateHeaders = {'Cache-Control': 'no-store'}
const json = (body: unknown) => Response.json(body, {headers: privateHeaders})
const bad = (message: string) => new APIError(studentsAdminMessage(message), 400, null, true)

function requireAdmin(req: PayloadRequest) {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('You do not have permission to perform this action.', 403, null, true)
}

function id(value: unknown) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : 0
  if (!validCourseId(n)) throw bad('Invalid ID.')
  return n
}

function download(filename: string, headers: readonly string[], rows: unknown[][]) {
  return new Response(encodeStudentCsv(headers, rows), {
    headers: {...privateHeaders, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`},
  })
}

const get: Endpoint['handler'] = async req => {
  requireAdmin(req)
  const url = new URL(req.url!)
  const params = url.searchParams
  const view = params.get('view')
  const db = req.payload.db.pool
  const search = (params.get('q') || '').trim().slice(0, 254)
  if (view === 'template') return download('student-template.csv', csvFields, [])
  if (view === 'choices') {
    const courses = params.get('kind') === 'course'
    const {rows} = await db.query(courses
      ? `SELECT id, title AS label FROM courses WHERE position(lower($1) in lower(title))>0 OR id::text=$1
          OR slug=lower($1) ORDER BY title,id LIMIT 50`
      : `SELECT id, concat_ws(' · ',name,email) AS label FROM users WHERE role='learner'
          AND (position(lower($1) in lower(coalesce(name,'')))>0 OR position(lower($1) in lower(email))>0)
          ORDER BY name,id LIMIT 50`, [search])
    return json({choices: rows})
  }
  if (view === 'enrollments') {
    const kind = params.get('kind')
    if (kind !== 'course' && kind !== 'learner') throw bad('Invalid record type.')
    const page = Number(params.get('page') || 1)
    if (!Number.isInteger(page) || page < 1 || page > 100000) throw bad('Invalid page.')
    const {rows} = await db.query(kind === 'course'
      ? `SELECT e.user_id AS id, concat_ws(' · ',u.name,u.email) AS label FROM enrollments e
          JOIN users u ON u.id=e.user_id AND u.role='learner' WHERE e.revoked_at IS NULL AND e.course_id=$1 ORDER BY u.name,u.id LIMIT 51 OFFSET $2`
      : `SELECT e.course_id AS id, c.title AS label FROM enrollments e JOIN courses c ON c.id=e.course_id
          WHERE e.revoked_at IS NULL AND e.user_id=$1 ORDER BY c.title,c.id LIMIT 51 OFFSET $2`, [id(params.get('id')), (page - 1) * 50])
    return json({rows: rows.slice(0, 50), more: rows.length > 50})
  }
  const course = params.has('course') ? id(params.get('course')) : null
  const consent = params.get('consent')
  if (consent && !['true', 'false'].includes(consent)) throw bad('Invalid marketing consent filter.')
  const page = Number(params.get('page') || 1)
  if (!Number.isInteger(page) || page < 1 || page > 100000) throw bad('Invalid page.')
  const {rows} = await db.query(`SELECT u.id, u.name, u.email,
    (SELECT count(*)::int FROM enrollments e WHERE e.revoked_at IS NULL AND e.user_id=u.id) AS "courseCount",
    u.google_subject IS NOT NULL AS "googleBound", u.disabled, coalesce(u.marketing_consent,false) AS "marketingConsent", u.created_at AS "createdAt"
    FROM users u WHERE u.role='learner' AND NOT u.test_user AND (position(lower($1) in lower(coalesce(u.name,'')))>0 OR position(lower($1) in lower(u.email))>0)
      AND ($2::int IS NULL OR EXISTS(SELECT 1 FROM enrollments e WHERE e.revoked_at IS NULL AND e.user_id=u.id AND e.course_id=$2))
      AND ($3::boolean IS NULL OR coalesce(u.marketing_consent,false)=$3)
    ORDER BY u.created_at DESC,u.id DESC LIMIT $4 OFFSET $5`,
  [search, course, consent ? consent === 'true' : null, view === 'export' ? null : 51, view === 'export' ? 0 : (page - 1) * 50])
  if (view === 'export') return download('students.csv', ['Name', 'Email', 'Course count', 'Google linked', 'Disabled', 'Marketing consent', 'Created at'],
    rows.map(row => [row.name, row.email, row.courseCount, row.googleBound, row.disabled, row.marketingConsent, row.createdAt.toISOString()]))
  return json({rows: rows.slice(0, 50), more: rows.length > 50})
}

async function readBody(req: PayloadRequest) {
  if (!req.headers.get('content-type')?.startsWith('application/json') || !req.body) throw bad('A JSON body is required.')
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    bytes += chunk.value.byteLength
    if (bytes > csvByteLimit * 2 + 4096) {
      await reader.cancel()
      throw new APIError('The file is too large.', 413, null, true)
    }
    chunks.push(chunk.value)
  }
  try {
    const data = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)))
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid body')
    return data
  } catch {
    throw bad('Use JSON and a UTF-8 CSV file.')
  }
}

const post: Endpoint['handler'] = async req => {
  requireAdmin(req)
  const origin = req.payload.config.serverURL || new URL(req.url!).origin
  if (req.headers.get('origin') !== origin) throw new APIError('You do not have permission to perform this action.', 403, null, true)
  const data = await readBody(req)
  const pool = req.payload.db.pool
  try {
    if (data.action === 'enroll' || data.action === 'unenroll') {
      const learner = id(data.learnerId)
      const course = id(data.courseId)
      await inTransaction(pool, async db => {
        const exists = await db.query("SELECT 1 FROM users WHERE id=$1 AND role='learner' FOR UPDATE", [learner])
        if (!exists.rowCount) throw bad('Learner not found.')
        const repository = studentRepository(db, true)
        if (!(await repository.findCourseIds([course])).length) throw bad('Course not found.')
        if (data.action === 'enroll') await repository.addEnrollments(learner, [course])
        else await db.query("UPDATE enrollments SET revoked_at=now(),revoked_reason='manual',updated_at=now() WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL", [learner, course])
      })
      return json({ok: true})
    }
    if (typeof data.csv !== 'string' || Buffer.byteLength(data.csv) > csvByteLimit) throw bad('Provide a CSV file of up to 2 MB.')
    if (data.action === 'columns') return json(inspectSmoove(data.csv))
    if (data.action !== 'preview' && data.action !== 'confirm') throw bad('Unknown action.')
    const {rows: known} = await pool.query('SELECT id,slug FROM courses')
    const courseMap = new Map<string, number>()
    for (const course of known) {
      courseMap.set(String(course.id), course.id)
      if (course.slug) courseMap.set(course.slug, course.id)
    }
    const parsed = data.preset === 'smoove'
      ? smooveRows(data.csv, data.tags, new Map(known.filter(course => course.slug).map(course => [course.slug, course.id])))
      : studentCsvRows(data.csv, data.mapping as CsvMapping, courseMap)
    const previewStudent = createEnrollStudent(studentRepository(pool, false))
    const results = []
    const valid: {row: number; input: StudentInput}[] = []
    const matched = new Set<number>()
    for (const row of parsed) {
      if ('error' in row) { results.push({...row, error: studentsAdminMessage(row.error)}); continue }
      try {
        const result = await previewStudent(row.input, {preview: true, coursesVerified: true})
        if (result.studentId !== null && matched.has(result.studentId)) {
          throw new StudentInputError('More than one row matches the same account.')
        }
        if (result.studentId !== null) matched.add(result.studentId)
        valid.push(row)
        results.push({row: row.row, email: row.input.email, action: result.action, enroll: result.addedCourseIds.length, warning: [row.warning, result.warning].filter((value): value is string => Boolean(value)).map(studentsAdminMessage).join(' ') || undefined})
      } catch (error) {
        if (!(error instanceof StudentInputError)) throw error
        results.push({row: row.row, error: studentsAdminMessage(error.message)})
      }
    }
    const errors = results.filter(row => 'error' in row).length
    if (data.action === 'preview' || errors || !valid.length) return json({confirmed: false, errors, rows: results})
    return json(await inTransaction(pool, async db => {
      const repository = studentRepository(db, true)
      if (valid.some(({input}) => input.externalIds?.smooveId)) await repository.lockSmoove!()
      const writeStudent = createEnrollStudent(repository)
      const touched = new Set<number>()
      const counts = {create: 0, update: 0, unchanged: 0, enroll: 0}
      for (const {input} of valid.sort((a, b) => a.input.email < b.input.email ? -1 : a.input.email > b.input.email ? 1 : 0)) {
        const result = await writeStudent(input)
        if (result.studentId !== null && touched.has(result.studentId)) {
          throw new StudentInputError('More than one row matches the same account.')
        }
        if (result.studentId !== null) touched.add(result.studentId)
        counts[result.action]++
        counts.enroll += result.addedCourseIds.length
      }
      return {confirmed: true, counts}
    }))
  } catch (error) {
    if (error instanceof StudentInputError) throw bad(error.message)
    throw error
  }
}

export const studentEndpoints: Endpoint[] = [{path: route, method: 'get', handler: get}, {path: route, method: 'post', handler: post}]
