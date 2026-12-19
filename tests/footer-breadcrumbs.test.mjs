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

test('article detail keeps the Articles parent when the primary menu omits it', () => {
  const parent = {href: '/articles', label: 'מאמרים'}
  for (const path of ['/articles/5008', '/articles/5008/', '/articles/hebrew-slug']) {
    assert.deepEqual(breadcrumbParent(path, []), parent)
    assert.deepEqual(breadcrumbParent(path, [{href: '/', label: 'בית'}, {href: '/courses', label: 'קורסים'}]), parent)
  }
  assert.deepEqual(breadcrumbParent('/articles/5008', [{href: '/articles/5008', label: 'Current article'}]), parent)
  assert.equal(breadcrumbParent('/articles-other/5008', []), null)
  assert.equal(breadcrumbParent('/articles/', []), null)
})
