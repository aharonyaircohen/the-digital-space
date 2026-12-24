import {APIError, type Endpoint, type PayloadRequest} from 'payload'
import type {Pool} from '../database/transaction.ts'
import {encodeStudentCsv} from '../students/csv.ts'

export const COURSE_INTEREST_COLUMNS = [
  'Submitted at',
  'Name',
  'Email',
  'Phone',
  'Course ID',
  'Marketing consent',
  'Wording version',
  'Source',
] as const

export type CourseInterestRow = {
  id: number
  createdAt: string
  name: string
  email: string
  phone: string
  slug: string
  marketingOptIn: boolean
  marketingOptInLabel: string
  marketingWordingVersion: string
  source: string
}

type CourseInterestDbRow = {
  id: number
  created_at: Date | string
  name: string | null
  email: string | null
  phone: string | null
  slug: string | null
  marketing_opt_in: boolean | null
  marketing_wording_version: string | null
  source: string | null
}

const listSql = `
  -- course-interest: append-only evidence from the public interest form
  SELECT id, created_at, name, email, phone, slug,
         marketing_opt_in, marketing_wording_version, source
  FROM course_interest
  ORDER BY created_at DESC, id DESC`

function isoDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(+date) ? String(value) : date.toISOString()
}

/** Shared read-only result for the admin JSON view and the CSV export. */
export async function listCourseInterest(pool: Pick<Pool, 'query'>): Promise<CourseInterestRow[]> {
  const {rows} = await pool.query<CourseInterestDbRow>(listSql)
  return rows.map(row => {
    const marketingOptIn = row.marketing_opt_in === true
    return {
      id: row.id,
      createdAt: isoDate(row.created_at),
      name: row.name ?? '',
      email: row.email ?? '',
      phone: row.phone ?? '',
      slug: row.slug ?? '',
      marketingOptIn,
      marketingOptInLabel: marketingOptIn ? 'Yes' : 'No',
      marketingWordingVersion: row.marketing_wording_version ?? '',
      source: row.source ?? '',
    }
  })
}

export async function buildCourseInterestCsv(pool: Pick<Pool, 'query'>): Promise<string> {
  const rows = await listCourseInterest(pool)
  return encodeStudentCsv(COURSE_INTEREST_COLUMNS, rows.map(row => [
    row.createdAt,
    row.name,
    row.email,
    row.phone,
    row.slug,
    row.marketingOptInLabel,
    row.marketingWordingVersion,
    row.source,
  ]))
}

export function requireCourseInterestAdmin(req: Pick<PayloadRequest, 'user'>) {
  if (req.user?.role !== 'admin' || req.user.disabled) throw new APIError('You do not have permission to perform this action.', 403, null, true)
}

const privateHeaders = {'Cache-Control': 'no-store'}

const list: Endpoint['handler'] = async req => {
  requireCourseInterestAdmin(req)
  return Response.json({rows: await listCourseInterest(req.payload.db.pool)}, {headers: privateHeaders})
}

const exportCsv: Endpoint['handler'] = async req => {
  requireCourseInterestAdmin(req)
  return new Response(await buildCourseInterestCsv(req.payload.db.pool), {
    headers: {
      ...privateHeaders,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="course-interest.csv"',
    },
  })
}

export const interestEndpoints: Endpoint[] = [
  // Not `/course-interest`: that path belongs to the collection REST API.
  {path: '/course-interest-list', method: 'get', handler: list},
  {path: '/course-interest-export', method: 'get', handler: exportCsv},
]
