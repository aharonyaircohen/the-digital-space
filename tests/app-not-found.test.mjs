import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { hasSessionCredentials } from '../app/(learner)/_components/learner-credentials.ts'
import { isSignedInLearner } from '../app/(learner)/_components/learner-role.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const hasSource = file => existsSync(new URL('../' + file, import.meta.url))

const globalNotFound = 'app/global-not-found.tsx'

test('the global 404 carries the approved Hebrew copy and a Hebrew document title', () => {
  const page = source(globalNotFound)
  assert.ok(page.includes('העמוד לא נמצא'), 'approved title')
  assert.ok(page.includes('ייתכן שהקישור שגוי או שהעמוד הועבר.'), 'approved body')
  assert.ok(page.includes('לעמוד הבית'), 'approved home label')
  assert.ok(source('app/(learner)/_components/not-found-content.tsx').includes('לקורסים שלי'), 'approved my-courses label')
  assert.match(page, /title:\s*'העמוד לא נמצא'/, 'document title uses the approved wording')
  assert.match(page, /title="העמוד לא נמצא"/)
  assert.match(page, /subtitle="ייתכן שהקישור שגוי או שהעמוד הועבר\."/)
})

test('home always points to / and my-courses points to /learn only for a signed-in learner', () => {
  const page = source(globalNotFound)
  const content = source('app/(learner)/_components/not-found-content.tsx')
  assert.match(page, /<NotFoundContent[^>]*href="\/" label="לעמוד הבית" signedIn=\{signedIn\}/)
  assert.match(content, /<Link className="site-button" href=\{href\} \{\.\.\.publicLinkProps\(href\)\}>\{label\}/)
  assert.match(content, /\{signedIn && <Link className="site-button site-button-secondary" href="\/learn">לקורסים שלי<\/Link>\}/)
  assert.match(page, /const signedIn = isSignedInLearner\(user\)/)
  assert.match(source('site/site.css'), /\.site-button\{[^}]*min-height:54px/)
  assert.doesNotMatch(page, /learnerSession/, 'not-found must not use the redirecting session helper')
  assert.match(source('app/(learner)/_components/learner-data.ts'), /export const readLearnerAuth = cache/)

  assert.equal(isSignedInLearner({role: 'learner'}), true)
  assert.equal(isSignedInLearner({role: 'admin'}), false)
  assert.equal(isSignedInLearner(null), false)
  assert.equal(isSignedInLearner(undefined), false)
  assert.equal(isSignedInLearner({}), false)
})

test('requests without supported session credentials are anonymous without an auth read', () => {
  for (const headers of [
    new Headers(),
    new Headers({cookie: 'theme=dark; locale=en'}),
    new Headers({cookie: 'payload-token='}),
    new Headers({cookie: '__Host-tds-google-attempt=abc'}),
    new Headers({authorization: 'Basic dXNlcjpwYXNz'}),
    new Headers({authorization: 'Bearer '}),
    new Headers({authorization: 'JWT '}),
  ]) {
    assert.equal(hasSessionCredentials(headers), false, [...headers].map(([key, value]) => key + '=' + value).join('; '))
  }
})

test('the credential check recognizes JWT cookies, auth headers and the Google learner cookie', () => {
  for (const headers of [
    new Headers({cookie: 'theme=dark; payload-token=abc'}),
    new Headers({cookie: '__Host-tds-google-session=abc; other=1'}),
    new Headers({authorization: 'Bearer abc'}),
    new Headers({authorization: 'JWT abc'}),
  ]) {
    assert.equal(hasSessionCredentials(headers), true, [...headers].map(([key, value]) => key + '=' + value).join('; '))
  }
})

test('the global 404 guards auth behind the credential check and degrades when auth throws', () => {
  const page = source(globalNotFound)
  const helper = page.match(/async function optionalLearnerUser\(requestHeaders: Headers\) \{[\s\S]*?\n\}/)
  assert.ok(helper, 'the auth read must be isolated so it can be skipped and caught')
  assert.match(helper[0], /if \(!hasSessionCredentials\(requestHeaders\)\) return null/, 'no credentials means no auth call')
  assert.match(helper[0], /const \{ user \} = await readLearnerAuth\(\)/)
  assert.match(helper[0], /try \{[\s\S]*catch[\s\S]*return null/, 'auth errors fall back to the anonymous 404')
  assert.equal([...page.matchAll(/readLearnerAuth\(\)/g)].length, 1, 'the 404 calls readLearnerAuth only inside the guarded helper')
  assert.match(page, /const user = await optionalLearnerUser\(requestHeaders\)/)
  assert.match(page, /import \{ hasSessionCredentials \} from '\.\/\(learner\)\/_components\/learner-credentials'/)
  const credentialsSource = source('app/(learner)/_components/learner-credentials.ts')
  assert.doesNotMatch(credentialsSource, /getPayload|payload\.auth|@payload-config/, 'the presence check must not initialize Payload')
})

test('the global 404 imports the token stylesheet with a path relative to app/', () => {
  const page = source(globalNotFound)
  assert.match(page, /import '\.\/tokens\.css'/, 'tokens.css must be imported as ./tokens.css from app/')
  assert.doesNotMatch(page, /import '\.\.\/tokens\.css'/, 'a ../tokens.css import escapes app/ and breaks compilation')
  assert.ok(hasSource('app/tokens.css'), 'the imported stylesheet must exist at app/tokens.css')
})

test('the global 404 resolves every relative import from its own directory', () => {
  const page = source(globalNotFound)
  const appDir = new URL('../app/', import.meta.url)
  const importSpecifiers = [...page.matchAll(/from '(\.[^']+)'/g)].map(match => match[1])
  for (const specifier of importSpecifiers) {
    const target = new URL(specifier, appDir)
    const resolved = [fileURLToPath(target), ...['.ts', '.tsx'].map(ext => fileURLToPath(target) + ext)]
    assert.ok(resolved.some(path => existsSync(path)), `import ${specifier} must resolve from app/`)
  }
  // Ensure learner-relative imports are present (no staging/environment import anymore)
  assert.ok(importSpecifiers.includes('./(learner)/_components/learner-credentials'))
  assert.ok(importSpecifiers.includes('./(learner)/_components/learner-data'))
  assert.ok(importSpecifiers.includes('./(learner)/_components/learner-role'))
  assert.ok(importSpecifiers.includes('./(learner)/_components/learner-theme'))
  assert.ok(importSpecifiers.includes('./(learner)/_components/portal-frame'))
})

test('the global 404 is a full document with RTL Hebrew chrome and no extra root layout', () => {
  assert.ok(hasSource(globalNotFound), 'app/global-not-found.tsx must exist for unmatched URLs')
  assert.equal(hasSource('app/layout.tsx'), false, 'do not wrap the multiple root layouts in a second html/body')
  assert.equal(hasSource('app/not-found.tsx'), false, 'a root app/not-found.tsx without a root layout 500s on unmatched URLs')
  const page = source(globalNotFound)
  assert.match(page, /export default async function GlobalNotFound\(\)/)
  assert.match(page, /<html lang="he" dir="rtl" suppressHydrationWarning>/)
  assert.match(page, /<body>/)
  assert.match(page, /<PortalFrame/)
  assert.match(page, /<LearnerTheme>/)
  assert.match(page, /<head>[\s\S]*<ThemeInitScript \/>[\s\S]*<\/head>[\s\S]*<body>/)
  assert.doesNotMatch(page, /previewEnabled/)
  assert.doesNotMatch(page, /InitColorSchemeScript|themeModeStorageKey/)
  assert.match(source('app/(learner)/_components/site-header.tsx'), />דילוג לתוכן<\/Link>/)
})

test('next.config.mjs enables experimental.globalNotFound inside withPayload without other flags', () => {
  const config = source('next.config.mjs')
  assert.match(config, /withPayload\(\{/, 'the config must stay wrapped in withPayload')
  const experimental = config.match(/experimental:\s*\{([^}]*)\}/)
  assert.ok(experimental, 'next.config.mjs must set an experimental block')
  assert.equal(experimental[1].trim(), 'globalNotFound: true', 'only the globalNotFound flag may be enabled')
})

test('the global 404 leaves Payload admin layouts untouched', () => {
  const page = source(globalNotFound)
  assert.doesNotMatch(page, /\(payload\)|@payloadcms\/next\/layouts/)
  const payloadLayout = source('app/(payload)/layout.tsx')
  assert.match(payloadLayout, /RootLayout\(\{children, config, importMap, serverFunction\}\)/)
  assert.match(payloadLayout, /import '@payloadcms\/next\/css'/)
})

test('the learner route-group not-found reuses the branded 404 content with learner wording', () => {
  const page = source('app/(learner)/not-found.tsx')
  assert.match(page, /import \{NotFoundContent\} from '\.\/_components\/not-found-content'/)
  assert.match(page, /import \{PortalFrame\} from '\.\/_components\/portal-frame'/)
  assert.match(page, /<PortalFrame centered wide>/)
  assert.match(page, /<NotFoundContent[\s\S]*\/>/)
  assert.match(page, /title="העמוד אינו זמין"/, 'learner title is preserved')
  assert.match(page, /subtitle="ייתכן שהקישור השתנה או שאין לך גישה לתוכן\."/, 'learner access wording is preserved')
  assert.match(page, /href="\/"/)
  assert.match(page, /label="לעמוד הבית"/, 'primary gold CTA stays the home action')
  assert.doesNotMatch(page, /LearnerButton|PageHeading|variant="outlined"/, 'no sparse outlined CTA')
  assert.doesNotMatch(page, /hasSessionCredentials|readLearnerAuth|optionalLearnerUser|signedIn=/, 'no duplicate auth logic')
})
