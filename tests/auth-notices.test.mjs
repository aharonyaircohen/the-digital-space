import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  authCopy, coursePageHref, helpEmail, helpMailto, loginNotice, loginView, noAccessView, safetyNotice, thanksView,
  maskEmail, googleDeniedNotice,
} from '../app/(learner)/_components/auth-notices.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('shared copy keeps the approved Hebrew wording verbatim', () => {
  assert.equal(authCopy.googleDeniedTitle, 'לא מצאנו הרשמה לחשבון הזה')
  assert.equal(authCopy.googleDeniedBody, 'ניסית להיכנס עם {MASKED}. אם נרשמת עם כתובת אחרת, התחבר עם חשבון ה-Google שלה. עדיין לא מסתדר? כתבו לנו ונעזור.')
  assert.equal(authCopy.googleRetry, 'הכניסה עם Google לא הושלמה. אפשר לנסות שוב.')
  assert.equal(authCopy.loginTitle, 'כניסה ללימוד')
  assert.equal(authCopy.loginGoogleSubtitle, 'יש לבחור את החשבון שאליו נשלחה ההזמנה לקורס.')
  assert.equal(authCopy.loginPasswordSubtitle, 'יש להשתמש בפרטי הכניסה שקיבלת מהצוות.')
  assert.equal(authCopy.googleUnavailable, 'הכניסה עם Google אינה זמינה כרגע.')
  assert.equal(authCopy.thanksTitle, 'התשלום התקבל')
  assert.equal(authCopy.thanksSubtitle, 'היכנסו עם חשבון Google באותה כתובת אימייל שהזנתם בתשלום.')
  assert.equal(authCopy.noAccessTitle, 'אין גישה לקורס בחשבון הזה')
  assert.equal(authCopy.noAccessBody, 'כדי לבחור חשבון Google אחר, יש לצאת ולהתחבר שוב.')
  assert.equal(authCopy.googleButton, 'כניסה עם Google')
  assert.equal(authCopy.googleButtonDenied, 'להתחבר עם חשבון אחר')
  assert.equal(authCopy.backToCourse, 'חזרה לדף הקורס')
  assert.equal(helpEmail, 'the.digital.reality.space@gmail.com')
  assert.equal(helpMailto, 'mailto:the.digital.reality.space@gmail.com')
  assert.equal(coursePageHref, '/courses/masa-banishima')
  assert.equal(safetyNotice, 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי')
})

test('maskEmail masks addresses per the specified rule', () => {
  assert.equal(maskEmail('robin@gmail.com'), 'ro***@gmail.com')
  assert.equal(maskEmail('robert@gmail.com'), 'ro***@gmail.com')
  assert.equal(maskEmail('a@x.example.invalid'), 'a***@x.example.invalid')
  assert.equal(maskEmail('ab@domain.com'), 'ab***@domain.com')
  assert.equal(maskEmail('  ROBIN@GMAIL.COM  '), 'ro***@gmail.com')
  assert.equal(maskEmail('user+tag@example.org'), 'us***@example.org')
})

test('maskEmail returns null for invalid values', () => {
  assert.equal(maskEmail(''), null)
  assert.equal(maskEmail(null), null)
  assert.equal(maskEmail(undefined), null)
  assert.equal(maskEmail('no-at-sign'), null)
  assert.equal(maskEmail('@domain.com'), null)
  assert.equal(maskEmail('user@'), null)
  assert.equal(maskEmail('user @domain.com'), null)
  // New invalid values from Codex Medium finding:
  assert.equal(maskEmail('user@@example.com'), null)       // double @
  assert.equal(maskEmail('user@example'), null)            // no dot in domain
  assert.equal(maskEmail('user\t@example.com'), null)     // embedded tab
  assert.equal(maskEmail('user\n@example.com'), null)     // embedded newline
})

test('googleDeniedNotice formats the body with masked email or falls back', () => {
  assert.equal(googleDeniedNotice('ro***@gmail.com'), 'ניסית להיכנס עם ro***@gmail.com. אם נרשמת עם כתובת אחרת, התחבר עם חשבון ה-Google שלה. עדיין לא מסתדר? כתבו לנו ונעזור.')
  assert.equal(googleDeniedNotice(null), 'אם נרשמת עם כתובת אחרת, התחבר עם חשבון ה-Google שלה. עדיין לא מסתדר? כתבו לנו ונעזור.')
})

test('login notices resolve only from the two agreed query values', () => {
  assert.equal(loginNotice('google_denied'), googleDeniedNotice(null))
  assert.equal(loginNotice('google_denied', 'ro***@gmail.com'), googleDeniedNotice('ro***@gmail.com'))
  assert.equal(loginNotice('google_retry'), authCopy.googleRetry)
  assert.equal(loginNotice(undefined), null)
  assert.equal(loginNotice('something_else'), null)
})

test('every auth state has a next step, the help mailto and the back link where required', () => {
  const login = loginView({google: true, passwordAllowed: false})
  const denied = loginView({notice: 'google_denied', google: true, passwordAllowed: false})
  const deniedWithEmail = loginView({notice: 'google_denied', google: true, passwordAllowed: false, maskedEmail: 'ro***@gmail.com'})
  const retry = loginView({notice: 'google_retry', google: true, passwordAllowed: false})
  const paid = thanksView(true)
  const fallback = thanksView(false)
  const access = noAccessView()
  const states = [login, denied, deniedWithEmail, retry, paid, fallback, access]

  for (const state of states) {
    assert.equal(state.helpMailto, helpMailto)
    assert.ok(state.nextStep, 'no state is a dead end')
  }
  for (const state of [login, denied, deniedWithEmail, retry, paid, fallback]) assert.equal(state.backHref, coursePageHref)

  assert.equal(login.nextStep, 'google')
  assert.equal(login.subtitle, authCopy.loginGoogleSubtitle)
  assert.equal(login.title, authCopy.loginTitle)
  assert.equal(login.isDenied, false)

  assert.equal(denied.nextStep, 'google')
  assert.equal(denied.notice, googleDeniedNotice(null))
  assert.equal(denied.title, authCopy.googleDeniedTitle)
  assert.equal(denied.isDenied, true)

  assert.equal(deniedWithEmail.notice, googleDeniedNotice('ro***@gmail.com'))
  assert.equal(deniedWithEmail.title, authCopy.googleDeniedTitle)
  assert.equal(deniedWithEmail.isDenied, true)

  assert.equal(retry.nextStep, 'google')
  assert.equal(retry.notice, authCopy.googleRetry)
  assert.equal(retry.title, authCopy.loginTitle)
  assert.equal(retry.isDenied, false)

  assert.equal(paid.nextStep, 'google')
  assert.equal(paid.title, authCopy.thanksTitle)
  assert.equal(paid.subtitle, authCopy.thanksSubtitle)
  assert.equal(fallback.nextStep, 'login')
  assert.equal(fallback.loginHref, '/login')
  assert.equal(access.nextStep, 'reauthenticate')
  assert.equal(access.title, authCopy.noAccessTitle)
  assert.equal(access.body, authCopy.noAccessBody)
  assert.equal(access.backHref, coursePageHref)
})

test('local login keeps its password and unconfigured fallbacks on the branded card', () => {
  const password = loginView({google: false, passwordAllowed: true})
  assert.equal(password.nextStep, 'password')
  assert.equal(password.subtitle, authCopy.loginPasswordSubtitle)
  assert.equal(password.google, false)
  assert.equal(password.password, true)
  assert.equal(password.helpMailto, helpMailto)
  assert.equal(password.backHref, coursePageHref)

  const unavailable = loginView({google: false, passwordAllowed: false})
  assert.equal(unavailable.nextStep, 'help')
  assert.equal(unavailable.subtitle, null)
  assert.equal(unavailable.unavailableNotice, authCopy.googleUnavailable)
  assert.equal(unavailable.helpMailto, helpMailto)
  assert.equal(unavailable.backHref, coursePageHref)
})

test('login shows the query notice and the unavailable message together, with one help line', () => {
  for (const query of ['google_denied', 'google_retry']) {
    const view = loginView({notice: query, google: false, passwordAllowed: false})
    assert.ok(view.notice, `${query} must keep its own notice`)
    assert.equal(view.unavailableNotice, authCopy.googleUnavailable)
  }

  const loginPage = source('app/(learner)/login/page.tsx')
  assert.match(loginPage, /const primaryNotice = view\.notice \?\? view\.unavailableNotice/)
  assert.match(loginPage, /const secondaryNotice = view\.notice && view\.unavailableNotice \? view\.unavailableNotice : null/)
  assert.match(loginPage, /notice=\{primaryNotice\} secondaryNotice=\{secondaryNotice\}/)

  const card = source('app/(learner)/_components/auth-card.tsx')
  assert.match(card, /\{notice && <AuthNotice showHelp=\{!secondaryNotice\} isDenied=\{isDenied\}>\{notice\}<\/AuthNotice>\}/)
  assert.match(card, /\{secondaryNotice && <AuthNotice>\{secondaryNotice\}<\/AuthNotice>\}/)
  assert.match(card, /\{!notice && !secondaryNotice && <AuthHelpLine \/>\}/)
})

test('no_access has a back link alongside contact and reauthentication', () => {
  assert.equal(noAccessView().backHref, coursePageHref)
  const card = source('app/(learner)/_components/auth-card.tsx')
  assert.match(card, /export function AccessNoticeCard\([\s\S]*?<AuthNotice>\{view\.body\}<\/AuthNotice>[\s\S]*?\{children\}[\s\S]*?<AuthBackToCourse \/>/)
  assert.match(card, /<Link href=\{helpMailto\}/)
  assert.match(source('app/(learner)/learn/page.tsx'), /<AccessNoticeCard><LogoutButton reauthenticate \/><\/AccessNoticeCard>/)
})

test('pages and shared components wire the card, notices, contact and next steps', () => {
  const loginPage = source('app/(learner)/login/page.tsx')
  assert.match(loginPage, /<PortalFrame centered>/)
  assert.match(loginPage, /<AuthCard title=\{view\.title\} subtitle=\{view\.subtitle\} notice=\{primaryNotice\} secondaryNotice=\{secondaryNotice\} isDenied=\{view\.isDenied\}>/)
  assert.match(loginPage, /authCopy\.googleButton/)
  assert.match(loginPage, /authCopy\.googleButtonDenied/)
  assert.match(loginPage, /<Paper variant="outlined"[\s\S]*?<LoginForm destination=\{requested\} \/>/)
  assert.match(loginPage, /view\.unavailableNotice/)

  const thanksPage = source('app/(learner)/purchase/thanks/page.tsx')
  assert.match(thanksPage, /<PortalFrame centered>/)
  assert.match(thanksPage, /<AuthCard title=\{view\.title\} subtitle=\{view\.subtitle\}>/)
  assert.match(thanksPage, /authCopy\.googleButton/)
  assert.match(thanksPage, /href=\{view\.loginHref\}/)

  const card = source('app/(learner)/_components/auth-card.tsx')
  assert.match(card, /role="status"/)
  assert.match(card, /borderInlineStart: '3px solid var\(--accent-text\)'/)
  assert.match(card, /'--focus': 'var\(--focus-on-shell\)'/)
  assert.match(card, /export function AuthNotice\([\s\S]*?<AuthHelpLine \/>/)
  assert.match(card, /<Link href=\{helpMailto\}/)
  assert.match(card, /\{helpEmail\}/)
  assert.match(card, /import \{ LearnerLink \} from '\.\/learner-link'/)
  assert.match(card, /<LearnerLink href=\{coursePageHref\}/)
  assert.doesNotMatch(card, /import NextLink from 'next\/link'/)
  assert.doesNotMatch(card, /component=\{NextLink\}/)
  assert.match(card, /\{authCopy\.backToCourse\}/)
  assert.match(card, /maxWidth: 480/)
  assert.match(card, /export function ContactButton/)
  assert.match(card, /כתבו לנו/)
  assert.match(card, /helpMailto/)
  assert.match(card, /isDenied && <ContactButton \/>/)

  const learnPage = source('app/(learner)/learn/page.tsx')
  assert.match(learnPage, /<AccessNoticeCard><LogoutButton reauthenticate \/><\/AccessNoticeCard>/)
  assert.doesNotMatch(learnPage, /kind="access"/)

  assert.doesNotMatch(source('app/(learner)/_components/site-footer.tsx'), /safetyNotice/)
})
