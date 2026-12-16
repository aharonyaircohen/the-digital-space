import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {legacyCourseRedirect} from '../staging/legacy-course-redirect.ts'

test('legacy public course redirects on staging and production, preserving query', () => {
  for (const origin of ['https://course-hub-private-preview.onrender.com', 'https://gameofcreation.tech']) {
    for (const query of ['', '?ref=old&next=%2Flearn']) {
      const response = legacyCourseRedirect(new URL(origin + '/courses/dmama-haya' + query))
      assert.equal(response.status, 308)
      assert.equal(response.headers.get('location'), origin + '/courses/masa-banishima' + query)
    }
  }
})

test('unrelated routes, private previews and lookalikes stay unchanged', () => {
  for (const path of ['/courses', '/courses/masa-banishima', '/courses/dmama-haya-other', '/courses/dmama-haya/lesson', '/learn/preview/dmama-haya']) {
    assert.equal(legacyCourseRedirect(new URL(path, 'https://example.invalid')), null)
  }
})

test('public preview links to live journey and proxy redirects before production gates', () => {
  const preview = readFileSync(new URL('../app/(learner)/_components/preview-config.ts', import.meta.url), 'utf8')
  assert.match(preview, /overviewHref: '\/courses\/masa-banishima'/)
  assert.doesNotMatch(preview, /overviewHref: '\/courses\/dmama-haya'/)
  const proxy = readFileSync(new URL('../proxy.ts', import.meta.url), 'utf8')
  assert.match(proxy, /legacyCourseRedirect\(request.nextUrl\)/)
  assert.ok(proxy.indexOf('if (courseRedirect) return courseRedirect') < proxy.indexOf('const blocked ='))
})
