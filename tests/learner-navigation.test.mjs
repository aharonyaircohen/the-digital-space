import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { routeFadeStyle } from '../app/(learner)/_components/route-fade-style.ts'

// No new learner-facing copy: the skeletons reuse the existing "טוען…" status.
const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const hasSource = file => existsSync(new URL('../' + file, import.meta.url))

test('shared learner back and outline links navigate on the client', () => {
  const back = source('app/(learner)/_components/back-to.tsx')
  assert.match(back, /import NextLink from 'next\/link'/)
  assert.match(back, /<Link component=\{NextLink\} href=\{href\}/)
  assert.doesNotMatch(back, /<Link href=\{href\}/)

  const outline = source('app/(learner)/_components/lesson-outline.tsx')
  assert.match(outline, /import NextLink from 'next\/link'/)
  assert.match(outline, /<Link component=\{NextLink\} href={`\/learn\/\$\{courseId\}\/\$\{lesson.id\}`}/)
  assert.doesNotMatch(outline, /<Link href={`\/learn/)
})

test('header, mobile nav and footer use Next Link for in-app hrefs only', () => {
  const header = source('app/(learner)/_components/site-header.tsx')
  assert.match(header, /import NextLink from 'next\/link'/)
  assert.match(header, /<Link id=\{learnerBrandId\} component=\{NextLink\} href=\{brandHref\}/)
  assert.match(header, /<Link id=\{learnerDesktopCoursesId\} component=\{NextLink\} href="\/learn"/)
  assert.match(header, /<MenuItem component=\{NextLink\} href="\/learn"/)
  assert.doesNotMatch(header, /<MenuItem component="a" href="\/learn"/)
  assert.doesNotMatch(header, /<Link id=\{learnerDesktopCoursesId\} href=/)
  // Skip links and hash-only destinations stay plain anchors.
  assert.match(header, /<Link href="#learner-main"/)

  const nav = source('app/(learner)/_components/mobile-learner-nav.tsx')
  assert.match(nav, /import NextLink from 'next\/link'/)
  assert.match(nav, /<Button component=\{NextLink\} href="\/learn" aria-current=/)
  assert.match(nav, /<Button key=\{course.id\} component=\{NextLink\} href={`\/learn\/\$\{course.id\}`}/)
  assert.match(nav, /<Button component=\{NextLink\} href="\/learn\/preview"/)
  assert.doesNotMatch(nav, /<Button href="\/learn/)
  assert.match(nav, /<Button href="mailto:/)

  const footer = source('app/(learner)/_components/site-footer.tsx')
  assert.match(footer, /<Link component=\{NextLink\} href="\/learn"/)
  assert.match(footer, /<Link href=\{help\}/)
})

test('lesson prev/next and the other in-app learner buttons use Next Link', () => {
  const lesson = source('app/(learner)/learn/[courseId]/[lessonId]/page.tsx')
  assert.match(lesson, /import NextLink from 'next\/link'/)
  assert.match(lesson, /<Button component=\{NextLink\} variant="outlined" fullWidth href={`\/learn\/\$\{course.id\}\/\$\{neighbor.id\}`}/)
  assert.match(lesson, /<Button href=\{pdfHref\}/)
  assert.match(lesson, /\/learn\/\$\{course.id\}\?lesson=\$\{lessonId\}/, 'video ?lesson= behavior is untouched')

  for (const file of [
    'app/(learner)/learn/page.tsx',
    'app/(learner)/learn/preview/page.tsx',
    'app/(learner)/learn/preview/dmama-haya/page.tsx',
    'app/(learner)/learn/error.tsx',
    'app/(learner)/not-found.tsx',
    'app/(learner)/purchase/thanks/page.tsx',
    'app/(learner)/_components/auth-card.tsx',
    'app/(learner)/_components/public-course-preview.tsx',
  ]) {
    const text = source(file)
    assert.match(text, /import NextLink from 'next\/link'/, file)
    assert.match(text, /component=\{NextLink\}/, file)
  }
  assert.match(source('app/(learner)/learn/error.tsx'), /onClick=\{\(\) => window\.location\.reload\(\)\}/)
  assert.doesNotMatch(source('app/(learner)/_components/video-course.tsx'), /next\/link|component=\{NextLink\}/)
})

test('course/resume links are prefetched by the App Router', () => {
  const action = source('app/(learner)/_components/course-action.tsx')
  assert.match(action, /<Button component=\{NextLink\}/)
  assert.doesNotMatch(action, /prefetch=\{false\}/)
  assert.match(action, /'טוען…'/)
})

test('the three /learn routes show the shared branded skeleton', () => {
  for (const [file, variant] of [
    ['app/(learner)/learn/loading.tsx', 'courses'],
    ['app/(learner)/learn/[courseId]/loading.tsx', 'course'],
    ['app/(learner)/learn/[courseId]/[lessonId]/loading.tsx', 'lesson'],
  ]) {
    assert.ok(hasSource(file), file)
    const text = source(file)
    assert.match(text, /<LearnerLoading/)
    assert.match(text, new RegExp(`variant="${variant}"`))
    assert.match(text, /from '(?:\.\.\/)+_components\/learner-loading'/)
  }

  const skeleton = source('app/(learner)/_components/learner-loading.tsx')
  for (const token of ['--night', '--paper', '--paper-2', '--r-md', '--water', '--ink-muted']) {
    assert.ok(skeleton.includes(`var(${token})`), `skeleton uses ${token}`)
  }
  assert.match(skeleton, /role="status" aria-live="polite"/)
  assert.match(skeleton, />טוען…</)
  assert.doesNotMatch(skeleton, /import[^\n]*(?:PortalFrame|loadLearnerNav)/)
  assert.doesNotMatch(skeleton, /<PortalFrame|loadLearnerNav\s*\(/)
})

test('the /learn fade wrapper reads the pathname and honors reduced motion', () => {
  const fade = source('app/(learner)/_components/route-fade.tsx')
  assert.match(fade, /usePathname\(\)/)
  assert.match(fade, /prefers-reduced-motion: reduce/)
  assert.match(fade, /routeFadeStyle\(/)
  assert.match(fade, /useLayoutEffect/)
  const styles = source('app/(learner)/_components/route-fade-style.ts')
  assert.match(styles, /opacity var\(--t-fast\) var\(--ease\)/)
  assert.match(source('app/(learner)/learn/layout.tsx'), /<RouteFade>/)
})

test('route fade is a no-op on first paint, same path and reduced motion', () => {
  assert.equal(routeFadeStyle('/learn/5/12', null, false, 'start'), undefined)
  assert.equal(routeFadeStyle('/learn/5/12', '/learn/5/12', false, 'end'), undefined)
  assert.equal(routeFadeStyle('/learn/5/12', '/learn/5', true, 'start'), undefined)
  assert.equal(routeFadeStyle('/learn/5/12', '/learn/5', true, 'end'), undefined)
  assert.equal(routeFadeStyle('/login', '/learn/5', false, 'start'), undefined)
  assert.equal(routeFadeStyle('/learn/5', '/login', true), undefined)
})

test('route fade applies the token-timed opacity transition on learner navigation', () => {
  assert.deepEqual(routeFadeStyle('/learn/5/12', '/learn/5', false, 'start'), {
    opacity: 0, transition: 'none',
  })
  assert.deepEqual(routeFadeStyle('/learn/5/12', '/learn/5', false, 'end'), {
    opacity: 1, transition: 'opacity var(--t-fast) var(--ease)',
  })
  assert.deepEqual(routeFadeStyle('/learn', '/login', false), {
    opacity: 1, transition: 'opacity var(--t-fast) var(--ease)',
  })
})
