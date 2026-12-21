import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'
import {authCopy, loginView} from '../app/(learner)/_components/auth-notices.ts'
import {isCourseRegistrationPath, learnerReturn} from '../auth/learner-return.ts'

const consent = '/courses/masa-banishima/consent'
const other = '/courses/another-course/consent'
const unsafe = [
  '//example.invalid/courses/a/consent', 'https://example.invalid' + consent,
  '/\\example.invalid/courses/a/consent', '/courses/../consent',
  '/courses/a/consent/../../admin', '/courses/a%2f..%2f../consent',
  '/courses/%61/consent', '/courses/a/consent?next=//example.invalid',
  consent + '#x', consent + '/', consent + '\n', consent + '\r',
  '/courses/a//consent', '/courses/a/b/consent',
  undefined, null, [consent], {next: consent},
]

test('registration copy welcomes first-time learners and identifies known and unknown courses', () => {
  for (const [next, title] of [[consent, authCopy.masaRegistrationTitle], [other, authCopy.registrationTitle]]) {
    for (const notice of [undefined, 'google_retry', 'google_denied']) {
      const view = loginView({next, notice, google: true, passwordAllowed: false})
      assert.equal(view.registration, true)
      assert.equal(view.title, title)
      assert.match(view.subtitle, /Google.*ליצור חשבון לומד.*לאישור והסכמה ולתשלום/)
      assert.doesNotMatch(view.subtitle, /החשבון שאליו נשלחה ההזמנה לקורס/)
    }
  }
  for (const next of [undefined, '/learn', '/learn/42', ...unsafe]) {
    const view = loginView({next, google: true, passwordAllowed: false})
    assert.equal(view.registration, false)
    assert.equal(view.title, authCopy.loginTitle)
    assert.equal(view.subtitle, authCopy.loginGoogleSubtitle)
  }
})

test('consent destinations are canonical relative paths and fail closed for URL tricks', () => {
  for (const next of [consent, other]) {
    assert.equal(isCourseRegistrationPath(next), true)
    assert.equal(learnerReturn(next), next)
    assert.equal(new URL(next, 'https://example.invalid').origin, 'https://example.invalid')
  }
  for (const next of unsafe) {
    assert.equal(isCourseRegistrationPath(next), false)
    assert.equal(learnerReturn(next), '/learn')
  }
})

// Run the actual async route with request/config seams; keep its view and JSX.
async function loadLoginPage() {
  const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  const reactUrl = import.meta.resolve('react')
  const container = name => moduleUrl(`import {createElement as h} from '${reactUrl}'; export function ${name}({title, subtitle, children}) { return h('section', null, title && h('h1', null, title), subtitle && h('p', null, subtitle), children) }`)
  const replacements = new Map([
    ['../../../site/seo', new URL('../site/seo.ts', import.meta.url).href],
    ['next/headers', moduleUrl('export async function cookies() {return {get() {return undefined}}}')],
    ['../../../auth/google-config', moduleUrl(`export {learnerReturn} from '${new URL('../auth/learner-return.ts', import.meta.url)}'; export const googleConfig = () => ({})`)],
    ['../../../staging/environment', moduleUrl("export const appEnvironment = () => 'production'")],
    ['../_components/auth-card', container('AuthCard')],
    ['../_components/portal-frame', container('PortalFrame')],
    ['../_components/session-actions', moduleUrl('export const LoginForm = () => null')],
    ['../_components/auth-notices', new URL('../app/(learner)/_components/auth-notices.ts', import.meta.url).href],
    ['../../../auth/google-tokens', moduleUrl("export const googleDeniedCookie = 'fixture'; export const verifyDeniedValue = () => null")],
  ])
  let source = readFileSync(new URL('../app/(learner)/login/page.tsx', import.meta.url), 'utf8')
  source = source.replace(/from (['"])([^'"]+)\1/g, (original, quote, specifier) => {
    if (specifier === 'next') return original
    return `from '${replacements.get(specifier) ?? import.meta.resolve(specifier)}'`
  })
  const js = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText
    .replaceAll('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime')))
  return (await import(moduleUrl(js))).default
}

test('rendered /login switches context and preserves only the validated Google form destination', async () => {
  const LoginPage = await loadLoginPage()
  for (const next of [undefined, '/learn', consent, other, ...unsafe]) {
    const html = renderToStaticMarkup(await LoginPage({searchParams: Promise.resolve({next})}))
    const registration = next === consent || next === other
    assert.equal(html.includes('שלבי ההרשמה'), registration)
    assert.equal(html.includes(authCopy.registrationSubtitle), registration)
    assert.equal(html.includes(authCopy.loginGoogleSubtitle), !registration)
    if (registration) {
      for (const step of authCopy.registrationSteps) assert.ok(html.includes(step))
      assert.match(html, /aria-current="step"/)
    }
    assert.ok(html.includes('/auth/google/attempt?next=' + encodeURIComponent(learnerReturn(next))))
    assert.ok(html.includes('method="post"'))
    assert.ok(html.includes(authCopy.googleButton))
  }
})
