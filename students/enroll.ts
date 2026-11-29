import { normalizePhone } from './phone.ts'

export const studentSources = ['manual', 'csv_import', 'smoove_import', 'payment_webhook', 'other', 'coupon'] as const
export type StudentSource = typeof studentSources[number]
export const externalIdKeys = ['smooveId', 'brevoId', 'paymentCustomerId'] as const
export type ExternalIds = Partial<Record<typeof externalIdKeys[number], string | null>>

export type StudentInput = {
  email: string
  name: string
  courseIds: number[]
  source: StudentSource
  phone?: string | null
  marketingConsent?: boolean
  smooveOptOut?: boolean
  externalIds?: ExternalIds
}
type Student = {
  id: number
  role: string
  disabled?: boolean
  email?: string
  name: string
  source: StudentSource
  phone: string | null
  marketingConsent: boolean
  marketingConsentAt: string | null
  externalIds: ExternalIds
}
export type StudentWrite = Omit<Student, 'id' | 'role' | 'disabled'> & {email: string}

export interface StudentRepository {
  lockSmoove?(): Promise<void>
  findBySmooveId?(id: string): Promise<Student | undefined>
  findByEmail(email: string): Promise<Student | undefined>
  findCourseIds(ids: number[]): Promise<number[]>
  enrollmentIds(studentId: number): Promise<number[]>
  saveStudent(id: number | undefined, student: StudentWrite): Promise<number>
  addEnrollments(studentId: number, courseIds: number[]): Promise<number[]>
}

export class StudentInputError extends Error {}

export const normalizeStudentEmail = (value: string) => value.trim().toLowerCase()
export function validCourseId(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 2147483647
}

export function consentTimestamp(before: boolean, after: boolean, previous: string | null, now: () => string) {
  if (!after) return null
  return before ? previous : now()
}

export function normalizeStudent(input: StudentInput): StudentInput {
  const email = normalizeStudentEmail(input.email)
  const name = input.name.trim()
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new StudentInputError('כתובת האימייל אינה תקינה.')
  if (!name || name.length > 120) throw new StudentInputError('יש להזין שם באורך 1–120 תווים.')
  if (!studentSources.includes(input.source)) throw new StudentInputError('מקור הלומד אינו תקין.')
  if (input.courseIds.some(id => !validCourseId(id))) throw new StudentInputError('מזהה קורס אינו תקין.')
  if (input.marketingConsent !== undefined && typeof input.marketingConsent !== 'boolean') throw new StudentInputError('ערך הסכמה לדיוור אינו תקין.')
  const phone = input.phone?.trim() ? normalizePhone(input.phone) ?? input.phone.trim() : null
  if (phone && phone.length > 64) throw new StudentInputError('מספר הטלפון ארוך מדי.')
  const externalIds: ExternalIds = {}
  for (const key of externalIdKeys) {
    const value = input.externalIds?.[key]
    if (value === undefined) continue
    if (value !== null && (typeof value !== 'string' || value.length > 160)) throw new StudentInputError('מזהה חיצוני אינו תקין.')
    externalIds[key] = value?.trim() || null
  }
  return {...input, email, name, ...(input.phone !== undefined ? {phone} : {}), courseIds: [...new Set(input.courseIds)].sort((a, b) => a - b), externalIds}
}

export function smooveConsent(imported?: boolean, optOut?: boolean, existing?: boolean) {
  if (optOut) return false
  return imported === true || existing === true
}

export function createEnrollStudent(repository: StudentRepository, now = () => new Date().toISOString()) {
  return async function enrollStudent(raw: StudentInput, options: {preview?: boolean; coursesVerified?: boolean} = {}) {
    const input = normalizeStudent(raw)
    if (!options.coursesVerified && input.courseIds.length) {
      const found = new Set(await repository.findCourseIds(input.courseIds))
      const unknown = input.courseIds.filter(id => !found.has(id))
      if (unknown.length) throw new StudentInputError('מזהי קורס לא מוכרים: ' + unknown.join(', '))
    }
    const smooveId = input.externalIds?.smooveId
    if (smooveId && !options.preview) await repository.lockSmoove?.()
    const byEmail = await repository.findByEmail(input.email)
    const bySmoove = smooveId ? await repository.findBySmooveId?.(smooveId) : undefined
    if (input.source === 'smoove_import' && smooveId && byEmail &&
        ((bySmoove && byEmail.id !== bySmoove.id) ||
          (byEmail.externalIds.smooveId && byEmail.externalIds.smooveId !== smooveId))) {
      throw new StudentInputError('האימייל ומזהה Smoove משויכים לרשומות שונות.')
    }
    if (input.source !== 'smoove_import' && bySmoove && bySmoove.id !== byEmail?.id) {
      throw new StudentInputError('מזהה Smoove כבר משויך לחשבון אחר.')
    }
    const existing = byEmail ?? (input.source === 'smoove_import' ? bySmoove : undefined)
    if (existing && existing.role !== 'learner') throw new StudentInputError('האימייל משויך לחשבון ניהול.')
    if (existing?.externalIds.smooveId &&
        smooveId !== undefined && existing.externalIds.smooveId !== smooveId) {
      throw new StudentInputError('מזהה Smoove קיים אינו ניתן להחלפה בייבוא זה.')
    }
    const nextConsent = input.smooveOptOut !== undefined
      ? smooveConsent(input.marketingConsent, input.smooveOptOut, existing?.marketingConsent)
      : input.marketingConsent ?? existing?.marketingConsent ?? false
    const student: StudentWrite = {
      email: input.email,
      name: input.name,
      source: input.source,
      phone: input.phone === undefined ? existing?.phone ?? null : input.phone,
      marketingConsent: nextConsent,
      marketingConsentAt: consentTimestamp(existing?.marketingConsent ?? false, nextConsent, existing?.marketingConsentAt ?? null, now),
      externalIds: {...existing?.externalIds, ...input.externalIds},
    }
    const changed = !existing || student.name !== existing.name || student.source !== existing.source ||
      student.phone !== existing.phone || student.marketingConsent !== existing.marketingConsent ||
      externalIdKeys.some(key => (student.externalIds[key] ?? null) !== (existing.externalIds[key] ?? null))
    const currentIds = existing && input.courseIds.length ? new Set(await repository.enrollmentIds(existing.id)) : new Set<number>()
    const missing = input.courseIds.filter(id => !currentIds.has(id))
    const action: 'create' | 'update' | 'unchanged' = !existing ? 'create' : changed ? 'update' : 'unchanged'
    if (options.preview) return {action, studentId: existing?.id ?? null, addedCourseIds: missing,
      ...(!byEmail && bySmoove?.email ? {warning: `נמצאה התאמה לפי מזהה Smoove לחשבון ${bySmoove.email}. כתובת הכניסה נשארה כפי שהיא.`} : {})}
    const studentId = changed ? await repository.saveStudent(existing?.id, student) : existing.id
    const addedCourseIds = missing.length ? await repository.addEnrollments(studentId, missing) : []
    return {action, studentId, addedCourseIds}
  }
}
