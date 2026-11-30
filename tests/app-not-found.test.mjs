import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { isSignedInLearner } from '../app/(learner)/_components/learner-role.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const hasSource = file => existsSync(new URL('../' + file, import.meta.url))

test('app-level not-found carries the approved Hebrew copy and a Hebrew document title', () => {
  const page = source('app/not-found.tsx')
  assert.ok(page.includes('העמוד לא נמצא'), 'approved title')
  assert.ok(page.includes('ייתכן שהקישור שגוי או שהעמוד הועבר.'), 'approved body')
  assert.ok(page.includes('לעמוד הבית'), 'approved home label')
  assert.ok(page.includes('לקורסים שלי'), 'approved my-courses label')
  assert.match(page, /title:\s*'העמוד לא נמצא'/, 'document title uses the approved wording')
  assert.match(page, /title="העמוד לא נמצא"/)
  assert.match(page, /subtitle="ייתכן שהקישור שגוי או שהעמוד הועבר\."/)
})

test('home always points to / and my-courses points to /learn only for a signed-in learner', () => {
  const page = source('app/not-found.tsx')
  // The home button is unconditional; the my-courses button is behind the auth predicate.
  assert.match(page, /<Button href="\/"[^>]*>לעמוד הבית<\/Button>/)
  assert.match(page, /\{signedIn && <Button href="\/learn"[^>]*>לקורסים שלי<\/Button>\}/)
  assert.match(page, /const signedIn = isSignedInLearner\(user\)/)
  assert.match(page, /minHeight: 44/)
  assert.doesNotMatch(page, /learnerSession/, 'not-found must not use the redirecting session helper')
  assert.match(source('app/(learner)/_components/learner-data.ts'), /export const readLearnerAuth = cache/)

  assert.equal(isSignedInLearner({role: 'learner'}), true)
  assert.equal(isSignedInLearner({role: 'admin'}), false)
  assert.equal(isSignedInLearner(null), false)
  assert.equal(isSignedInLearner(undefined), false)
  assert.equal(isSignedInLearner({}), false)
})

test('the 404 is an App Router not-found with RTL Hebrew chrome and no extra root layout', () => {
  assert.ok(hasSource('app/not-found.tsx'))
  assert.equal(hasSource('app/layout.tsx'), false, 'do not wrap the multiple root layouts in a second html/body')
  const page = source('app/not-found.tsx')
  assert.match(page, /export default async function NotFound\(\)/)
  assert.match(page, /<html lang="he" dir="rtl"/)
  assert.match(page, /<PortalFrame/)
  assert.match(page, /<LearnerTheme previewEnabled=\{preview\}>/)
  assert.match(page, /InitColorSchemeScript[\s\S]*themeModeStorageKey/)
  assert.match(source('app/(learner)/_components/site-header.tsx'), />דילוג לתוכן<\/Link>/)
})

test('the app-level 404 leaves Payload admin layouts untouched', () => {
  const page = source('app/not-found.tsx')
  assert.doesNotMatch(page, /\(payload\)|@payloadcms\/next\/layouts/)
  const payloadLayout = source('app/(payload)/layout.tsx')
  assert.match(payloadLayout, /RootLayout\(\{children, config, importMap, serverFunction\}\)/)
  assert.match(payloadLayout, /import '@payloadcms\/next\/css'/)
})

test('the learner route-group not-found keeps its original wording', () => {
  assert.equal(source('app/(learner)/not-found.tsx'), `import Button from '@mui/material/Button'
import { PageHeading, PortalFrame } from './_components/portal-frame'

export default function NotFound() {
  return <PortalFrame>
    <PageHeading title="העמוד אינו זמין" subtitle="ייתכן שהקישור השתנה או שאין לך גישה לתוכן." />
    <Button href="/learn" variant="outlined" sx={{ minHeight: 44 }}>לקורסים שלי</Button>
  </PortalFrame>
}
`)
})
