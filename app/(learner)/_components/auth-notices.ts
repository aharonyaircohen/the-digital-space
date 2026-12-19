import { googleRegistrationPath, isCourseRegistrationPath, learnerReturn } from '../../../auth/learner-return.ts'

export const helpEmail = 'the.digital.reality.space@gmail.com'
export const helpMailto = 'mailto:' + helpEmail
export const coursePageHref = '/courses/masa-banishima'
export const loginHref = '/login'

/** Kept in sync with the learner footer; the rendered safety line is not otherwise touched. */
export const safetyNotice = 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי'

export const authCopy = {
  googleButton: 'כניסה עם Google',
  googleButtonDenied: 'להתחבר עם חשבון אחר',
  backToCourse: 'חזרה לדף הקורס',
  helpLabel: 'עזרה ויצירת קשר:',
  loginTitle: 'כניסה ללימוד',
  registrationTitle: 'הרשמה לקורס',
  masaRegistrationTitle: 'הרשמה ל־מסע בנשימה',
  registrationSubtitle: 'ברוכים הבאים! גם אם זו ההרשמה הראשונה שלכם, נכנסים כאן עם Google כדי ליצור חשבון לומד ולהמשיך ישירות לאישור והסכמה ולתשלום.',
  registrationStepsLabel: 'שלבי ההרשמה',
  registrationSteps: ['1. כניסה', '2. אישור והסכמה', '3. תשלום'],
  loginGoogleSubtitle: 'יש לבחור את החשבון שאליו נשלחה ההזמנה לקורס.',
  loginPasswordSubtitle: 'יש להשתמש בפרטי הכניסה שקיבלת מהצוות.',
  googleUnavailable: 'הכניסה עם Google אינה זמינה כרגע.',
  googleDeniedTitle: 'לא מצאנו הרשמה לחשבון הזה',
  googleDeniedBody: 'ניסית להיכנס עם {MASKED}. אם נרשמת עם כתובת אחרת, התחבר עם חשבון ה-Google שלה. עדיין לא מסתדר? כתבו לנו ונעזור.',
  googleRetry: 'הכניסה עם Google לא הושלמה. אפשר לנסות שוב.',
  thanksTitle: 'התשלום התקבל',
  thanksSubtitle: 'היכנסו עם חשבון Google באותה כתובת אימייל שהזנתם בתשלום.',
  thanksFallback: 'לעמוד הכניסה',
  noAccessTitle: 'אין גישה לקורס בחשבון הזה',
  noAccessBody: 'כדי לבחור חשבון Google אחר, יש לצאת ולהתחבר שוב.',
} as const

export function maskEmail(email: string): string | null {
  if (!email || typeof email !== 'string') return null
  const normalized = email.trim().toLowerCase()
  // Validate complete address: must match ^[^@\s]+@[^@\s]+\.[^@\s]+$ and be <= 254 chars
  if (normalized.length > 254) return null
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) return null
  // Reject any remaining whitespace (tabs, newlines etc.) - the regex already ensures no \s,
  // but double-check by verifying no whitespace exists in the trimmed string
  if (/\s/.test(normalized)) return null
  const atIndex = normalized.indexOf('@')
  const local = normalized.slice(0, atIndex)
  const domain = normalized.slice(atIndex + 1)
  const maskedLocal = local.length >= 2 ? local.slice(0, 2) + '***' : local + '***'
  return maskedLocal + '@' + domain
}

export function googleDeniedNotice(maskedEmail: string | null): string {
  if (maskedEmail) {
    return authCopy.googleDeniedBody.replace('{MASKED}', maskedEmail)
  }
  return 'אם נרשמת עם כתובת אחרת, התחבר עם חשבון ה-Google שלה. עדיין לא מסתדר? כתבו לנו ונעזור.'
}

export function loginNotice(notice: string | undefined, maskedEmail?: string | null): string | null {
  if (notice === 'google_denied') return googleDeniedNotice(maskedEmail ?? null)
  if (notice === 'google_retry') return authCopy.googleRetry
  return null
}

export function loginView({
  notice,
  google,
  passwordAllowed,
  maskedEmail,
  next,
}: {next?: unknown; notice?: string; google: boolean; passwordAllowed: boolean; maskedEmail?: string | null}) {
  const unavailable = !google && !passwordAllowed
  const destination = learnerReturn(next)
  const registration = isCourseRegistrationPath(destination)
  return {
    registration,
    title: registration ? (destination === googleRegistrationPath ? authCopy.masaRegistrationTitle : authCopy.registrationTitle) : notice === 'google_denied' ? authCopy.googleDeniedTitle : authCopy.loginTitle,
    subtitle: registration ? authCopy.registrationSubtitle : google ? authCopy.loginGoogleSubtitle : passwordAllowed ? authCopy.loginPasswordSubtitle : null,
    notice: loginNotice(notice, maskedEmail),
    google,
    password: passwordAllowed,
    unavailable,
    unavailableNotice: unavailable ? authCopy.googleUnavailable : null,
    nextStep: google ? 'google' : passwordAllowed ? 'password' : 'help',
    helpMailto,
    backHref: coursePageHref,
    isDenied: notice === 'google_denied',
  }
}

export function thanksView(google: boolean) {
  return {
    title: authCopy.thanksTitle,
    subtitle: authCopy.thanksSubtitle,
    google,
    nextStep: google ? 'google' : 'login',
    loginHref,
    helpMailto,
    backHref: coursePageHref,
  }
}

export function noAccessView() {
  return {
    title: authCopy.noAccessTitle,
    body: authCopy.noAccessBody,
    nextStep: 'reauthenticate',
    helpMailto,
    backHref: coursePageHref,
  }
}
