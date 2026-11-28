import { normalizePhone } from './phone.ts'
import { parse } from 'csv-parse/sync'
import { normalizeStudent, StudentInputError, validCourseId, type StudentInput } from './enroll.ts'

export const csvFields = ['name', 'email', 'phone', 'marketingConsent', 'courses', 'smooveId'] as const
export type CsvMapping = Partial<Record<typeof csvFields[number], number>>
export const csvRowLimit = 5000
export const csvByteLimit = 2 * 1024 * 1024

export function readStudentCsv(csv: string) {
  let records: {record: string[]; info: {lines: number}}[]
  try {
    records = parse(csv, {
      bom: true, info: true, skip_empty_lines: true, relax_column_count: true,
      max_record_size: 32_768, to: csvRowLimit + 2,
    }) as unknown as typeof records
  } catch (error) {
    const line = (error as {lines?: number}).lines
    throw new StudentInputError('מבנה CSV לא תקין' + (line ? ' ליד שורה ' + line : '') + '.')
  }
  const [header, ...rows] = records
  if (!header || header.record.length < 2 || header.record.length > 100) throw new StudentInputError('נדרשת שורת כותרות עם 2–100 עמודות.')
  if (rows.length > csvRowLimit) throw new StudentInputError('אפשר לייבא עד 5,000 שורות בקובץ אחד.')
  return {columns: header.record.map(value => value.trim()), rows}
}

export function validateMapping(mapping: CsvMapping, columnCount: number) {
  if (!mapping || !Number.isInteger(mapping.name) || !Number.isInteger(mapping.email)) {
    throw new StudentInputError('יש למפות את עמודות השם והאימייל.')
  }
  const columns = csvFields.flatMap(key => mapping[key] === undefined ? [] : [mapping[key]])
  if (columns.some(i => !Number.isInteger(i) || i < 0 || i >= columnCount) || new Set(columns).size !== columns.length) {
    throw new StudentInputError('כל שדה חייב להיות ממופה לעמודה נפרדת בקובץ.')
  }
}

export function parseConsent(value: string) {
  if (!value) return undefined
  if (['true', '1', 'yes', 'כן'].includes(value.toLowerCase())) return true
  if (['false', '0', 'no', 'לא'].includes(value.toLowerCase())) return false
  throw new StudentInputError('ערך ההסכמה לדיוור אינו תקין.')
}

export function phoneWarning(phone: string) {
  return phone.trim() && !normalizePhone(phone) ? 'מספר הטלפון נשמר כפי שהופיע בקובץ. לא זוהה פורמט בינלאומי תקין.' : undefined
}

export type CsvRow = {row: number; input: StudentInput; warning?: string} | {row: number; error: string}

export function studentCsvRows(csv: string, mapping: CsvMapping, courses: Map<string, number>) {
  const {columns, rows} = readStudentCsv(csv)
  validateMapping(mapping, columns.length)
  const emails = new Set<string>()
  return rows.map(({record, info}): CsvRow => {
    const row = info.lines
    try {
      if (record.length !== columns.length) throw new StudentInputError('מספר העמודות בשורה אינו תואם לכותרת.')
      const get = (key: keyof CsvMapping) => mapping[key] === undefined ? '' : record[mapping[key]!].trim()
      const references = get('courses').split(';').map(value => value.trim().toLowerCase()).filter(Boolean)
      const courseIds = references.map(reference => {
        const id = courses.get(reference)
        if (id === undefined || !validCourseId(id)) throw new StudentInputError('קורס לא מוכר: ' + reference)
        return id
      })
      const phone = mapping.phone === undefined ? '' : record[mapping.phone]
      const smooveId = get('smooveId')
      const input = normalizeStudent({
        name: get('name'), email: get('email'), courseIds, source: 'csv_import',
        marketingConsent: parseConsent(get('marketingConsent')),
        ...(phone.trim() ? {phone} : {}), ...(smooveId ? {externalIds: {smooveId}} : {}),
      })
      if (emails.has(input.email)) throw new StudentInputError('אימייל כפול בקובץ.')
      emails.add(input.email)
      const warning = phoneWarning(phone)
      return {row, input, ...(warning ? {warning} : {})}
    } catch (error) {
      if (!(error instanceof StudentInputError)) throw error
      return {row, error: error.message}
    }
  })
}

function cell(value: unknown) {
  if (typeof value === 'number') return String(value)
  const raw = value == null ? '' : String(value)
  // Excel and other spreadsheet apps evaluate cells beginning with these characters.
  const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(raw) ? "'" + raw : raw
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function encodeStudentCsv(headers: readonly string[], rows: unknown[][]) {
  return '\uFEFF' + [headers, ...rows].map(columns => columns.map(cell).join(',')).join('\r\n') + '\r\n'
}
