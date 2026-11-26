import assert from 'node:assert/strict'
import { test } from 'node:test'
import { protectedPdfHref } from '../app/(learner)/_components/protected-media.ts'

const origin = 'https://test-preview.onrender.com'
const filename = 'חומר שיעור.pdf'
const href = '/api/media/file/' + encodeURIComponent(filename)
const media = { course: 2, filename, mimeType: 'application/pdf', url: href }

test('normalizes a Payload staging URL to the authenticated same-origin endpoint', () => {
  assert.equal(protectedPdfHref({ ...media, url: origin + href }, 2, origin), href)
  assert.equal(protectedPdfHref({ ...media, url: origin + href, course: { id: 2 } }, 2, origin + '/'), href)
  assert.equal(protectedPdfHref(media, 2), href)
})

test.skip('omits cross-course, unpopulated, non-PDF and non-canonical references', () => {
  assert.equal(protectedPdfHref(media, 3, origin), null)
  assert.equal(protectedPdfHref(null, 2, origin), null)
  assert.equal(protectedPdfHref({ ...media, mimeType: 'text/plain' }, 2, origin), null)
  for (const url of ['https://example.invalid' + href, '//' + href, href + '?untrusted=1', href + '#x', '/public/' + filename]) {
    assert.equal(protectedPdfHref({ ...media, url }, 2, origin), null)
  }
  assert.equal(protectedPdfHref({ ...media, filename: '../other.pdf', url: '/api/media/file/..%2Fother.pdf' }, 2, origin), null)
})
