export const helpEmail = 'the.digital.reality.space@gmail.com'
export const helpMailto = 'mailto:' + helpEmail
export const coursePageHref = '/courses/masa-banishima'
export const loginHref = '/login'

/** Kept in sync with the learner footer; the rendered safety line is not otherwise touched. */
export const safetyNotice = 'תרגול חווייתי, לא טיפול או תחליף לייעוץ מקצועי'

export const authCopy = {
  googleButton: 'כניסה עם Google',
  backToCourse: 'חזרה לדף הקורס',
  helpLabel: 'עזרה ויצירת קשר:',
  loginTitle: 'כניסה ללימוד',
  loginGoogleSubtitle: 'יש לבחור את החשבון שאליו נשלחה ההזמנה לקורס.',
  loginPasswordSubtitle: 'יש להשתמש בפרטי הכניסה שקיבלת מהצוות.',
  googleUnavailable: 'הכניסה עם Google אינה זמינה כרגע.',
  googleDenied: 'לא מצאנו הרשמה לכתובת הזו. אם שילמת עם כתובת אחרת, פנה אלינו ונעדכן.',
  googleRetry: 'הכניסה עם Google לא הושלמה. אפשר לנסות שוב.',
  thanksTitle: 'התשלום התקבל',
  thanksSubtitle: 'היכנסו עם חשבון Google באותה כתובת אימייל שהזנתם בתשלום.',
  thanksFallback: 'לעמוד הכניסה',
  noAccessTitle: 'אין גישה לקורס בחשבון הזה',
  noAccessBody: 'כדי לבחור חשבון Google אחר, יש לצאת ולהתחבר שוב.',
} as const

export function loginNotice(notice: string | undefined): string | null {
  if (notice === 'google_denied') return authCopy.googleDenied
  if (notice === 'google_retry') return authCopy.googleRetry
  return null
}

export function loginView({notice, google, passwordAllowed}: {notice?: string; google: boolean; passwordAllowed: boolean}) {
  const unavailable = !google && !passwordAllowed
  return {
    title: authCopy.loginTitle,
    subtitle: google ? authCopy.loginGoogleSubtitle : passwordAllowed ? authCopy.loginPasswordSubtitle : null,
    notice: loginNotice(notice),
    google,
    password: passwordAllowed,
    unavailable,
    unavailableNotice: unavailable ? authCopy.googleUnavailable : null,
    nextStep: google ? 'google' : passwordAllowed ? 'password' : 'help',
    helpMailto,
    backHref: coursePageHref,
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
