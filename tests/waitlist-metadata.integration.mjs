// Run by run-public-social.sh against an actual production Next server and disposable DB.
import assert from 'node:assert/strict'
import {Window} from 'happy-dom'
import {assertSocial} from './public-social-metadata.integration.mjs'

const origin = process.env.PROOF_BASE_URL
assert.equal(new URL(origin).hostname, '127.0.0.1', 'owned loopback server required')
const enabled = process.env.WAITLIST_RENDER_STATE === 'enabled'
assert.ok(['enabled', 'disabled'].includes(process.env.WAITLIST_RENDER_STATE))
const path = '/courses/fixture-social-waitlist/waitlist'
const cases = enabled ? [
  {path: '/courses/fixture-disabled/waitlist', status: 404},
  {path: '/courses/fixture-missing/waitlist', status: 404},
  {path: path + '?cohort=invalid-cohort', status: 404},
  {path, status: 200},
  {path: path + '?cohort=next&utm_source=private-tracking&sent=1', status: 200},
] : [{path, status: 404}]
for (const entry of cases) {
  for (const agent of ['Mozilla/5.0', 'Twitterbot/1.0']) {
    const response = await fetch(origin + entry.path, {headers: {'user-agent': agent}, redirect: 'manual', signal: AbortSignal.timeout(20000)})
    const html = await response.text()
    const label = `${process.env.WAITLIST_RENDER_STATE} ${entry.path} [${agent}]`
    assert.equal(response.status, entry.status, label + ': HTTP status')
    assert.match(response.headers.get('content-type'), /text\/html/, label)
    const window = new Window()
    try {
      const document = new window.DOMParser().parseFromString(html, 'text/html')
      const robots = [...document.querySelectorAll('meta[name="robots"]')].flatMap(meta => meta.getAttribute('content').split(',').map(value => value.trim()))
      assert.ok(robots.includes('noindex'), label + ': rendered noindex')
      assert.ok(robots.includes('nofollow'), label + ': rendered nofollow')
      assert.ok(!robots.includes('index') && !robots.includes('follow'), label + ': no permissive robots')
      if (entry.status === 200) {
        const tags = assertSocial(html, {path: entry.path, expectedTitle: 'Course fixture waitlist', expectedDescription: 'Visible course fixture lead', expectedImage: '/images/social/brand-default.jpg', noindex: true}, origin, agent.startsWith('Twitterbot'))
        assert.equal(tags['og:title'], 'Course fixture waitlist')
        assert.equal(document.querySelector('meta[name="description"]')?.getAttribute('content'), 'Visible course fixture lead')
        assert.equal(tags.canonical, origin + path)
        assert.equal(tags['og:url'], origin + path)
      }
      console.log('PASS rendered waitlist: ' + label + ' status=' + response.status + ' robots=' + robots.join(','))
    } finally {await window.happyDOM.close()}
  }
}
