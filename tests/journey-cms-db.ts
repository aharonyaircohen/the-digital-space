import {up as lifecycleUp} from '../migrations/20261218_160000_cms_lifecycle'
import assert from 'node:assert/strict'
import type {Payload} from 'payload'
import type {User} from '../payload-types'
import {journeySeedCopy, seedJourney} from '../site/journey'
import {up, down} from '../migrations/20261215_220000_journey_copy'

export async function proveJourneyCMS(payload: Payload, admin: User) {
  const args = {db: payload.db.drizzle, payload} as Parameters<typeof up>[0]
  assert.equal((await payload.count({collection: 'site-journeys'})).totalDocs, 0, 'Owned empty fixture only')
  await down(args)
  await up(args)
  await lifecycleUp(args)
  await seedJourney(payload)
  const journey = (await payload.find({collection: 'site-journeys'})).docs[0]
  assert.deepEqual(journey.copy, journeySeedCopy)
  const publicRead = () => payload.find({collection: 'site-journeys', overrideAccess: false, draft: false})
  await seedJourney(payload)
  assert.equal((await publicRead()).totalDocs, 1)
  const edited = {...journeySeedCopy, skipLink: 'Owned editorial draft'}
  await payload.update({collection: 'site-journeys', id: journey.id, user: admin, overrideAccess: false,
    draft: true, data: {copy: JSON.stringify(edited), _status: 'draft'}})
  await seedJourney(payload)
  assert.deepEqual((await publicRead()).docs[0].copy, journeySeedCopy)
  assert.deepEqual((await payload.findByID({collection: 'site-journeys', id: journey.id, draft: true})).copy, edited)
  await payload.update({collection: 'site-journeys', id: journey.id, user: admin, overrideAccess: false,
    data: {copy: JSON.stringify(edited), _status: 'published'}})
  await seedJourney(payload)
  assert.deepEqual((await publicRead()).docs[0].copy, edited)
  for (const user of [undefined, {...admin, role: 'learner'}, {...admin, disabled: true}]) {
    await assert.rejects(payload.update({collection: 'site-journeys', id: journey.id, user: user as User,
      overrideAccess: false, data: {copy: journeySeedCopy}}))
  }
  await assert.rejects(payload.update({collection: 'site-journeys', id: journey.id, user: admin,
    overrideAccess: false, data: {copy: {...journeySeedCopy, skipLink: 'הרפיה'}}}))
  // Restore only the owned fixture for the actual browser comparison.
  await payload.update({collection: 'site-journeys', id: journey.id, data: {copy: journeySeedCopy, _status: 'published'}})
  console.log('PASS journey CMS: additive migration roundtrip, exact CMS characters, seed idempotency, draft isolation, edit preservation, admin permissions, field-specific legacy exception')
}
