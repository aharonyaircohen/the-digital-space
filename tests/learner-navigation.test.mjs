import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { routeFadeStyle } from '../app/(learner)/_components/route-fade-style.ts'

// No new learner-facing copy: the skeletons reuse the existing "טוען…" status.
const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const hasSource = file => existsSync(new URL('../' + file, import.meta.url))

test('shared learner back and outline links navigate on the client', () => {
  const back = source('app/(learner)/_components/back-to.tsx')
  assert.match(back, /import \{ LearnerLink \} from '\.\/learner-link'/)
  assert.match(back, /<LearnerLink href=\{href\}/)
  assert.doesNotMatch(back, /import NextLink from 'next\/link'/)
  assert.doesNotMatch(back, /component=\{NextLink\}/)

  const outline = source('app/(learner)/_components/lesson-outline.tsx')
  assert.match(outline, /import \{ LearnerLink \} from '\.\/learner-link'/)
  assert.match(outline, /<LearnerLink href={`\/learn\/\$\{courseId\}\/\$\{lesson.id\}`}/)
  assert.doesNotMatch(outline, /import NextLink from 'next\/link'/)
  assert.doesNotMatch(outline, /component=\{NextLink\}/)
})

test('header, mobile nav and footer use Next Link for in-app hrefs only', () => {
  const header = source('app/(learner)/_components/site-header.tsx')
  assert.match(header, /import NextLink from 'next\/link'/)
  assert.match(source('site/learning-area.ts'), /href: '\/learn', label: 'הקורסים שלי'/)
  assert.match(header, /import \{learningArea\} from '\.\.\/\.\.\/\.\.\/site\/learning-area'/)
  assert.match(header, /<Link id=\{learnerBrandId\} component=\{NextLink\} href="\/"/)
  assert.match(header, /<Link id=\{learnerDesktopCoursesId\} component=\{NextLink\} href=\{learningArea.href\}/)
  assert.match(header, /<MenuItem component=\{NextLink\} href=\{learningArea.href\}/)
  assert.match(header, /<MenuItem component=\{NextLink\} href=\{accountPageHref\}/)
  assert.ok(header.includes('{accountNavLabel}'), 'the desktop avatar menu labels the account entry')
  assert.match(header, /import \{\s*accountNavLabel, accountPageHref\s*\} from '\.\/account-copy'/)
  assert.doesNotMatch(header, /<MenuItem component="a" href="\/learn"/)
  assert.doesNotMatch(header, /<Link id=\{learnerDesktopCoursesId\} href=/)
  // Skip links and hash-only destinations stay plain anchors.
  assert.match(header, /<Link href="#learner-main"/)

  const nav = source('app/(learner)/_components/mobile-learner-nav.tsx')
  assert.match(nav, /import NextLink from 'next\/link'/)
  assert.match(nav, /<Button component=\{NextLink\} href="\/learn" aria-current=/)
  assert.match(nav, /<Button key=\{course.id\} component=\{NextLink\} href={`\/learn\/\$\{course.id\}`}/)
  assert.match(nav, /<Button component=\{NextLink\} href="\/learn\/preview"/)
  assert.match(nav, /<Button component=\{NextLink\} href=\{accountPageHref\} aria-current=\{isCurrentAccount\(pathname\)/)
  assert.ok(nav.includes('{accountNavLabel}'), 'the mobile drawer labels the account entry')
  assert.match(nav, /import \{ accountNavLabel, accountPageHref \} from '\.\/account-copy'/)
  assert.doesNotMatch(nav, /<Button href="\/learn/)
  assert.match(nav, /<Button href="mailto:/)

  const footer = source('app/(learner)/_components/site-footer.tsx')
  assert.match(footer, /import \{ LearnerLink \} from '\.\/learner-link'/)
  assert.match(footer, /<LearnerLink href="\/"/)
  assert.match(footer, /<Link href=\{help\}/)
  assert.doesNotMatch(footer, /import NextLink from 'next\/link'/)
  assert.doesNotMatch(footer, /component=\{NextLink\}/)
})

// The 404 delegates its actions to shared branded content using Next Link
// directly, rather than passing a function through a MUI component prop.
function assertNotFoundNavigation(page) {
  assert.match(page, /import \{NotFoundContent\} from '\.\/_components\/not-found-content'/)
  assert.match(page, /<NotFoundContent/)
  assert.doesNotMatch(page, /component=\{|<a\b/)
  const content = source('app/(learner)/_components/not-found-content.tsx')
  assert.match(content, /import Link from 'next\/link'/)
  assert.match(content, /<Link className="site-button" href=\{href\} \{\.\.\.publicLinkProps\(href\)\}>/)
  assert.match(content, /<Link key=\{link.href\} href=\{link.href\} \{\.\.\.publicLinkProps\(link.href\)\}>/)
  assert.doesNotMatch(content, /component=\{|<a\b/)
}

test('lesson prev/next and the other in-app learner buttons use Next Link', () => {
  const lesson = source('app/(learner)/learn/[courseId]/[lessonId]/page.tsx')
  assert.match(lesson, /import \{ LessonNavigation, WrittenLessonFocus \} from/)
  assert.match(lesson, /<LessonNavigation courseId=\{course\.id\} currentId=\{lesson\.id\}/)
  assert.match(lesson, /<Button href=\{pdfHref\}/)
  assert.match(lesson, /\/learn\/\$\{course.id\}\?lesson=\$\{lessonId\}/, 'video ?lesson= behavior is untouched')
  assert.doesNotMatch(lesson, /import NextLink from 'next\/link'/)
  assert.doesNotMatch(lesson, /component=\{NextLink\}/)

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
    if (file === 'app/(learner)/learn/error.tsx') {
      // error.tsx is a client component, keeps NextLink
      assert.match(text, /import NextLink from 'next\/link'/, file)
      assert.match(text, /component=\{NextLink\}/, file)
    } else if (file === 'app/(learner)/not-found.tsx') {
      assertNotFoundNavigation(text)
    } else {
      // Server Components use the learner-link wrapper
      assert.match(text, /import \{ (LearnerLink|LearnerButton) \} from/, file)
      assert.match(text, /<(LearnerLink|LearnerButton)/, file)
      assert.doesNotMatch(text, /import NextLink from 'next\/link'/, file)
      assert.doesNotMatch(text, /component=\{NextLink\}/, file)
    }
  }
  assert.match(source('app/(learner)/learn/error.tsx'), /onClick=\{\(\) => window\.location\.reload\(\)\}/)
  assert.doesNotMatch(source('app/(learner)/_components/video-course.tsx'), /next\/link|component=\{NextLink\}/)
})

test('course/resume links are prefetched by the App Router', () => {
  const action = source('app/(learner)/_components/course-action.tsx')
  assert.match(action, /<Button component=\{NextLink\}/)
  assert.doesNotMatch(action, /prefetch=\{false\}/)
  assert.match(action, /'טוען…'/)
  // course-action.tsx is a client component, so it passes NextLink directly
})

test('no route-level loading.tsx exists under the /learn tree', () => {
  assert.ok(!hasSource('app/(learner)/learn/loading.tsx'), 'app/(learner)/learn/loading.tsx must not exist')
  assert.ok(!hasSource('app/(learner)/learn/[courseId]/loading.tsx'), 'app/(learner)/learn/[courseId]/loading.tsx must not exist')
  assert.ok(!hasSource('app/(learner)/learn/[courseId]/[lessonId]/loading.tsx'), 'app/(learner)/learn/[courseId]/[lessonId]/loading.tsx must not exist')
})

test('the /learn my-courses page wraps the course list in Suspense with LearnerLoading after access check', () => {
  const page = source('app/(learner)/learn/page.tsx')
  // Access check happens first
  assert.match(page, /const \{ session, docs \} = await loadEnrolledCourses\(\)/)
  // Then Suspense wraps the course list
  assert.match(page, /import \{ Suspense \} from 'react'/)
  assert.match(page, /import \{ LearnerLoading \} from/)
  assert.match(page, /<Suspense fallback=\{<LearnerLoading variant="courses" \/>}>/)
  // The Suspense wraps the list content, not the whole page
  assert.match(page, /docs\.length > 0 && \(\s*<Suspense fallback=\{<LearnerLoading variant="courses" \/>}>/)
})

test('course page wraps content after access checks in Suspense with LearnerLoading fallback', () => {
  const coursePage = source('app/(learner)/learn/[courseId]/page.tsx')

  // Course page imports Suspense and LearnerLoading
  assert.match(coursePage, /import \{ Suspense \} from 'react'/)
  assert.match(coursePage, /import \{ LearnerLoading \} from/)
  assert.match(coursePage, /<Suspense fallback=\{<LearnerLoading variant=/)
  // Access checks (learnerSession, parseId, enrolledCourse) happen before Suspense
  assert.match(coursePage, /const session = await learnerSession\(/)
  assert.match(coursePage, /const course = await enrolledCourse\(session/)
  assert.match(coursePage, /variant="course"/)
  // orderedLessons is loaded for every enrolled course before Suspense
  assert.match(coursePage, /const lessons = await orderedLessons\(session, course\.id\)/)
  assert.match(coursePage, /const videoLessons = lessons\.flatMap\(/)
  assert.match(coursePage, /youtubeVideoId\(youtubeUrl\)/)
  // ?lesson= validation for video courses happens before Suspense boundary
  assert.match(coursePage, /course\.format === 'video'/)
  assert.match(coursePage, /explicit !== undefined/)
  assert.match(coursePage, /typeof explicit !== 'string'/)
  assert.match(coursePage, /initialLessonId = parseId\(explicit\)/)
  assert.match(coursePage, /videoLessons\.some\(\(\{id\}\)/)
  assert.match(coursePage, /notFound\(\)/)
  // The validation and orderedLessons fetch occur before the OUTER Suspense boundary (the one wrapping CourseContent in the return statement)
  // Find the outer Suspense by locating the return statement first
  const returnIdx = coursePage.indexOf('return (')
  const outerSuspenseIdx = coursePage.indexOf('<Suspense fallback={', returnIdx)
  const beforeOuterSuspense = coursePage.slice(0, outerSuspenseIdx)
  assert.match(beforeOuterSuspense, /const lessons = await orderedLessons\(session, course\.id\)/)
  assert.match(beforeOuterSuspense, /const videoLessons = lessons\.flatMap\(/)
  assert.match(beforeOuterSuspense, /if \(course\.format === 'video' && explicit !== undefined\)/)
  assert.match(beforeOuterSuspense, /initialLessonId = parseId\(explicit\)/)
  assert.match(beforeOuterSuspense, /if \(!videoLessons\.some\(\(\{id\}\) => id === initialLessonId\)\) notFound\(\)/)
})

test('lesson page performs all lesson-existence and redirect checks before any Suspense fallback', () => {
  const lessonPage = source('app/(learner)/learn/[courseId]/[lessonId]/page.tsx')

  // Lesson page may import Suspense/LearnerLoading for other uses, but the main content
  // is rendered after all validation without a Suspense wrapper around the page content
  assert.match(lessonPage, /const session = await learnerSession\(/)
  assert.match(lessonPage, /const course = await enrolledCourse\(session/)

  // All lesson validation happens in the default export (LessonPage) before any rendering
  assert.match(lessonPage, /const survey = await readLearnerSurvey\(/)
  assert.match(lessonPage, /showBefore/)
  assert.match(lessonPage, /redirect\(/)
  assert.match(lessonPage, /const lessons = await orderedLessons\(/)
  assert.match(lessonPage, /const index = lessons\.findIndex\(/)
  assert.match(lessonPage, /if \(index === -1\) notFound\(\)/)
  assert.match(lessonPage, /course\.format === 'video'/)
  assert.match(lessonPage, /youtubeVideoId/)
  assert.match(lessonPage, /notFound\(\)/)
  assert.match(lessonPage, /redirect\(`\/learn\/\$\{course\.id\}\?lesson=\$\{lessonId\}`\)/)
  assert.match(lessonPage, /const docs = await visibleDocs<[^>]*>\(/)
  assert.match(lessonPage, /const lesson = docs\[0\]/)
  assert.match(lessonPage, /if \(!lesson\) notFound\(\)/)

  // The page renders LessonContent directly without wrapping it in Suspense
  assert.doesNotMatch(lessonPage, /<Suspense fallback=\{<LearnerLoading variant="lesson" \/>}>/)
  assert.match(lessonPage, /return <LessonContent /)
  // LearnerLoading is still imported but variant="lesson" is no longer used since Suspense was removed
})

test('the shared LearnerLoading component has correct tokens and no app-shell deps', () => {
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

test('Server Components under app/(learner) do not pass NextLink as component prop', () => {
  const serverComponentFiles = [
    'app/(learner)/account/page.tsx',
    'app/(learner)/_components/back-to.tsx',
    'app/(learner)/_components/lesson-outline.tsx',
    'app/(learner)/_components/auth-card.tsx',
    'app/(learner)/_components/public-course-preview.tsx',
    'app/(learner)/_components/site-footer.tsx',
    'app/(learner)/learn/page.tsx',
    'app/(learner)/learn/preview/page.tsx',
    'app/(learner)/learn/preview/dmama-haya/page.tsx',
    'app/(learner)/learn/[courseId]/[lessonId]/page.tsx',
    'app/(learner)/purchase/thanks/page.tsx',
    'app/(learner)/not-found.tsx',
  ]
  for (const file of serverComponentFiles) {
    const text = source(file)
    // These files must not import NextLink or use component={NextLink}
    assert.doesNotMatch(text, /import NextLink from 'next\/link'/, file)
    assert.doesNotMatch(text, /component=\{NextLink\}/, file)
    if (file === 'app/(learner)/not-found.tsx') {
      assertNotFoundNavigation(text)
      continue
    }
    if (file === 'app/(learner)/learn/[courseId]/[lessonId]/page.tsx') {
      assert.match(text, /<LessonNavigation/); assert.match(source('app/(learner)/_components/lesson-navigation.tsx'), /<LearnerButton/)
      continue
    }
    // They should use the learner-link wrapper instead
    assert.match(text, /import \{ Learner(Link|Button)(, Learner(Link|Button))? \} from/, file)
    assert.match(text, /<(LearnerLink|LearnerButton)/, file)
  }
})
