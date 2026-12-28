import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {releaseLessonBody} from '../deployment/chronic-dehydration-76-body.ts'
import {chronicDehydrationOpenEnabled} from '../courses/chronic-dehydration-policy.ts'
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
