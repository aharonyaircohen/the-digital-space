import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {breadcrumbParent} from '../app/(learner)/_components/breadcrumb-parent.ts'
const links = [{href: '/', label: 'Home'}, {href: '/courses', label: 'Courses'}, {href: '/articles', label: 'Articles'}, {href: '/courses/masa-banishima', label: 'Masa'}]
test('top-level pages never render a breadcrumb, including trailing slashes', () => {
  for (const path of ['/', '/courses', '/articles', '/login', '/courses/', '/water', '/systems']) assert.equal(breadcrumbParent(path, links), null)
})
test('detail navigation uses only the closest parent and respects segment boundaries', () => {
  assert.deepEqual(breadcrumbParent('/courses/masa-banishima', links), links[1])
  assert.deepEqual(breadcrumbParent('/articles/5008', links), links[2])
  assert.deepEqual(breadcrumbParent('/courses/masa-banishima/consent', links), links[3])
  assert.deepEqual(breadcrumbParent('/courses/masa-banishima/', links), links[1])
  assert.equal(breadcrumbParent('/courses-other/detail', links), null)
  assert.equal(breadcrumbParent('/unknown/detail', []), null)
  assert.deepEqual(links.map(link => link.href), ['/', '/courses', '/articles', '/courses/masa-banishima'])
})
test('breathwork disclaimer remains course-specific and not in global chrome', () => {
  const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  assert.doesNotMatch(source('app/(learner)/_components/site-footer.tsx'), /safetyNotice|עבודת נשימה/)
  assert.match(source('app/(landing)/courses/masa-banishima/body.tsx'), /copy.footerSafety/)
  assert.match(source('content/journey-copy.json'), /עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי/)
})
