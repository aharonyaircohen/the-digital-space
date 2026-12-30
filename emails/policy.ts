export const enrollmentConfirmationType = 'enrollment-confirmation' as const
export const enrollmentConfirmationCourseSlug = 'chronic-dehydration'
export const enrollmentConfirmationTemplateKey = 'enrollment-confirmation'
export const enrollmentConfirmationSenderName = 'אהרון כהן - משחק היצירה'
export const enrollmentConfirmationSubject = 'נרשמת לסדרה התייבשות כרונית - הכניסה כאן'
export const enrollmentConfirmationBody = `היי {{firstName}},

שמח שהצטרפת לסדרה התייבשות כרונית.

מחכים לך עשרה פרקים מוקלטים. אפשר לצפות בקצב שלך, לעצור, לחזור לפרק ולהמשיך מתי שנוח לך.

לכניסה לסדרה:
{{portalLink}}

הסדרה היא תוכן לימודי ואינה ייעוץ רפואי. בכל שאלה רפואית כדאי להתייעץ עם רופא או גורם מוסמך.

בהצלחה במסע,
אהרון כהן
משחק היצירה`

export type EmailType = typeof enrollmentConfirmationType
export type EmailPolicyConfig = {allowedTypes: EmailType[]; enrollmentCutoff: Date | null}
export type EmailDeliveryPolicy = {
  type: string
  courseSlug: string
  templateKey: string
  enrollmentCreatedAt?: Date | null
  test?: boolean
  cohortId?: number
  render?: {firstName?: string | null; courseId: number}
}

type Environment = Readonly<Record<string, string | undefined>>

// Missing policy denies all types. Unknown values are rejected rather than silently ignored.
export function readEmailPolicy(env: Environment = process.env): EmailPolicyConfig {
  const raw = env.EMAIL_ALLOWED_TYPES
  let allowedTypes: EmailType[] = []
  if (raw !== undefined && raw.trim() !== '') {
    const values = raw.split(',').map(value => value.trim())
    if (values.some(value => value !== enrollmentConfirmationType)) {
      throw new Error('EMAIL_ALLOWED_TYPES only supports enrollment-confirmation')
    }
    allowedTypes = [...new Set(values)] as EmailType[]
  }
  const rawCutoff = env.EMAIL_ENROLLMENT_CUTOFF
  let enrollmentCutoff: Date | null = null
  if (rawCutoff !== undefined && rawCutoff.trim() !== '') {
    const value = rawCutoff.trim()
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) {
      throw new Error('EMAIL_ENROLLMENT_CUTOFF must be a UTC ISO-8601 timestamp')
    }
    const parsed = new Date(value)
    const canonical = value.includes('.') ? value : value.replace('Z', '.000Z')
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== canonical) {
      throw new Error('EMAIL_ENROLLMENT_CUTOFF must be a valid UTC ISO-8601 timestamp')
    }
    enrollmentCutoff = parsed
  }
  return {allowedTypes, enrollmentCutoff}
}

export function isApprovedEnrollmentTemplate(key: string, courseSlug: string): boolean {
  return key === enrollmentConfirmationTemplateKey && courseSlug === enrollmentConfirmationCourseSlug
}

export function isAllowedEmailType(config: Pick<EmailPolicyConfig, 'allowedTypes'>, type: string): boolean {
  return type === enrollmentConfirmationType && config.allowedTypes.includes(enrollmentConfirmationType)
}

export function isEmailDeliveryAllowed(config: Pick<EmailPolicyConfig, 'allowedTypes' | 'enrollmentCutoff'> & {masaEnabled?: boolean}, policy: EmailDeliveryPolicy | undefined): boolean {
  if (config.masaEnabled === true && policy?.type === 'masa-course' && policy.courseSlug === 'masa-banishima' && policy.test !== true) {
    return Number.isSafeInteger(policy.cohortId) && policy.cohortId! > 0 && new RegExp(`^cohort-${policy.cohortId}-[a-z][a-z0-9-]{0,29}$`).test(policy.templateKey)
  }
  if (!policy || config.allowedTypes?.length !== 1 || config.allowedTypes[0] !== enrollmentConfirmationType) return false
  if (!(config.enrollmentCutoff instanceof Date) || !Number.isFinite(config.enrollmentCutoff.getTime())) return false
  if (policy.type !== enrollmentConfirmationType) return false
  if (!isApprovedEnrollmentTemplate(policy.templateKey, policy.courseSlug)) return false
  if (policy.test === true) return true
  const createdAt = policy.enrollmentCreatedAt
  if (!(createdAt instanceof Date) || !Number.isFinite(createdAt.getTime())) return false
  return createdAt.getTime() >= config.enrollmentCutoff.getTime()
}

export function normalizedEmailOrigin(value: string | undefined): string | null {
  if (!value) return null
  const origin = value.replace(/\/+$/, '')
  try {
    const parsed = new URL(origin)
    return ['https:', 'http:'].includes(parsed.protocol) && origin === parsed.origin ? origin : null
  } catch {return null}
}
