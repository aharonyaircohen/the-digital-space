import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {releaseLessonBody} from '../deployment/chronic-dehydration-76-body.ts'
import {chronicDehydrationOpenEnabled} from '../courses/chronic-dehydration-policy.ts'
import {assertChronicDehydration76Environment} from '../deployment/release-chronic-dehydration-76.ts'
import {chronicLessonTitle, chronicReferralVisible} from '../courses/chronic-dehydration-presentation.ts'
import {waitlistCourseAllowed, waterWaitlistProfile} from '../waitlist/course-profile.ts'
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/chronic-dehydration-76.json', import.meta.url)))

test('all approved bodies match the verified plan exactly; original source is unchanged and transformations are idempotent', () => {
  for (const {position,before,after} of fixtures) {
    const original = JSON.stringify(before)
    assert.deepEqual(releaseLessonBody(before,position),after, 'position '+position)
    assert.equal(JSON.stringify(before),original)
    assert.deepEqual(releaseLessonBody(after,position),after)
  }
  const body = {root:{children:[{type:'paragraph',children:[{type:'text',text:'Unchanged resources'}]}]}}
  assert.deepEqual(releaseLessonBody(body,10),body)
})

test('production presentation and water profile open only with both consistent HTTPS origins', t => {
  const saved = {...process.env}
  t.after(() => {for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env,saved)})
  Object.assign(process.env,{APP_ENV:'production',SERVER_URL:'https://gameofcreation.tech',NEXT_PUBLIC_SERVER_URL:'https://gameofcreation.tech'})
  assert.equal(chronicDehydrationOpenEnabled(),true)
  assert.equal(chronicLessonTitle('Original | התייבשות כרונית #1','chronic-dehydration-1'),'Original')
  assert.equal(chronicReferralVisible('chronic-dehydration-1',10,10,true),true)
  assert.equal(waitlistCourseAllowed('mayim-marvim'),true)
  assert.ok(waterWaitlistProfile('mayim-marvim'))
  process.env.NEXT_PUBLIC_SERVER_URL='http://gameofcreation.tech'
  assert.equal(chronicDehydrationOpenEnabled(),false)
  assert.equal(waitlistCourseAllowed('mayim-marvim'),false)
})

for (const APP_ENV of ['production', 'staging']) {
  test(`${APP_ENV} rejects HTTPS local and loopback origins in the gate and release assertion`, t => {
    const keys = ['APP_ENV', 'SERVER_URL', 'NEXT_PUBLIC_SERVER_URL', 'EMAIL_SENDING_ENABLED', 'WAITLIST_CONVERSION_ENABLED']
    const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]))
    t.after(() => {for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }})
    Object.assign(process.env, {APP_ENV, EMAIL_SENDING_ENABLED: 'false', WAITLIST_CONVERSION_ENABLED: 'false'})
    for (const host of ['localhost', 'sub.localhost', '127.0.0.1', '[::1]', '0.0.0.0', 'localhost.', 'sub.localhost.', '127.2.3.4']) {
      const origin = 'https://' + host
      Object.assign(process.env, {SERVER_URL: origin, NEXT_PUBLIC_SERVER_URL: origin})
      assert.equal(chronicDehydrationOpenEnabled(), false, origin)
      assert.throws(() => assertChronicDehydration76Environment(), {message: 'TASKS76_RELEASE_ENVIRONMENT_UNSAFE'}, origin)
    }
    if (APP_ENV === 'production') {
      Object.assign(process.env, {SERVER_URL: 'https://gameofcreation.tech', NEXT_PUBLIC_SERVER_URL: 'https://gameofcreation.tech'})
      assert.equal(chronicDehydrationOpenEnabled(), true)
      assert.doesNotThrow(() => assertChronicDehydration76Environment())
    }
  })
}
