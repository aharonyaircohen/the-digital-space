import {assertChronicDehydration76Positions} from './chronic-dehydration-76-positions.ts'
import type {Payload} from 'payload'
import {isDeepStrictEqual} from 'node:util'
import {inTransaction, type Connection, type Pool} from '../database/transaction.ts'
import {chronicDehydrationOpenEnabled, chronicDehydrationSlug} from '../courses/chronic-dehydration-policy.ts'
import {chronicDehydrationCopy as copy} from '../site/chronic-dehydration-draft-copy.ts'
import {releaseLessonBody} from './chronic-dehydration-76-body.ts'

export const releaseKey = 'tasks76-prod-2026-12-28'

async function provisionWaterWaitlist(db: Connection) {
  const {rows: existing} = await db.query('SELECT * FROM courses WHERE slug=$1 FOR UPDATE', ['mayim-marvim'])
  if (existing.length > 1) throw new Error('TASKS76_WAITLIST_DUPLICATE')
  let water = existing[0]
  if (!water) {
    ;({rows: [water]} = await db.query(`INSERT INTO courses
      (title,slug,format,state,catalog_display,interest_form_open,landing_enabled,landing_published,commerce_registration_mode,commerce_currency)
      VALUES ($1,'mayim-marvim','document','draft','hidden',false,true,true,'closed','ILS') RETURNING *`, [copy['waitlist.courseTitle']]))
  }
  // Existing editorial settings are authoritative. Only insert missing configuration;
  // never bump an editor's revision or restore a later closed/open policy on replay.
  const {rows: configuration} = await db.query('SELECT * FROM course_waitlist_configurations WHERE course_id=$1 FOR UPDATE', [water.id])
  const prior = configuration[0]
  const approvedDraft = prior?.wording_version === 'tasks76-draft-2026-12-28'
    && prior.headline === copy['waitlist.headline'] && prior.short_description === copy['waitlist.description']
    && prior.estimated_price_label === copy['waitlist.price'] && prior.confirmation_message === copy['waitlist.confirmation']
    && prior.cohort_label === null
  if (prior && !approvedDraft) return
  if (water.title !== copy['waitlist.courseTitle'] || water.archived_at || water.registration_paused || water.state !== 'draft'
    || water.catalog_display !== 'hidden' || !water.landing_enabled || !water.landing_published || water.interest_form_open
    || water.commerce_grow_page_url || water.commerce_grow_page_id || !['closed','interest'].includes(water.commerce_registration_mode)) {
    throw new Error('TASKS76_WAITLIST_DRIFT')
  }
  if ((await db.query('SELECT 1 FROM lessons WHERE course_id=$1 LIMIT 1', [water.id])).rows.length
    || (await db.query('SELECT 1 FROM course_cohorts WHERE course_id=$1 LIMIT 1', [water.id])).rows.length) throw new Error('TASKS76_WAITLIST_DRIFT')
  if (approvedDraft) await db.query('UPDATE course_waitlist_configurations SET wording_version=$2,revision=revision+1,updated_at=now() WHERE course_id=$1', [water.id,releaseKey])
  else await db.query(`INSERT INTO course_waitlist_configurations
    (course_id,headline,short_description,estimated_price_label,confirmation_message,cohort_label,wording_version)
    VALUES ($1,$2,$3,$4,$5,NULL,$6)`, [water.id,copy['waitlist.headline'],copy['waitlist.description'],copy['waitlist.price'],copy['waitlist.confirmation'],releaseKey])
  const {rows: policies} = await db.query('SELECT * FROM course_registration_policies WHERE course_id=$1 FOR UPDATE', [water.id])
  if (policies.length && policies[0].mode !== 'closed' && policies[0].mode !== 'waitlist') throw new Error('TASKS76_WAITLIST_POLICY_DRIFT')
  if (!policies.length) await db.query("INSERT INTO course_registration_policies(course_id,mode) VALUES($1,'waitlist')", [water.id])
  else if (policies[0].mode === 'closed') await db.query("UPDATE course_registration_policies SET mode='waitlist',revision=revision+1,updated_at=now() WHERE course_id=$1", [water.id])
  await db.query("UPDATE courses SET commerce_registration_mode='interest',interest_form_open=false,updated_at=now() WHERE id=$1", [water.id])
}

export function assertChronicDehydration76Environment() {
  if (process.env.APP_ENV !== 'production' || !chronicDehydrationOpenEnabled()
    || process.env.EMAIL_SENDING_ENABLED !== 'false' || process.env.WAITLIST_CONVERSION_ENABLED !== 'false') {
    throw new Error('TASKS76_RELEASE_ENVIRONMENT_UNSAFE')
  }
}

export async function isChronicDehydration76Complete(db: Pick<Pool, 'query'>) {
  return (await db.query('SELECT 1 FROM course_release_backups WHERE release_key=$1', [releaseKey])).rows.length > 0
}

/** A successful backup row is also the completion marker: all writes commit together. */
export async function releaseChronicDehydration76OnPool(pool: Pool) {
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL lock_timeout='10s'; SET LOCAL statement_timeout='30s'")
    // Shared seed lock serializes overlapping seed and release transactions.
    await db.query('SELECT pg_advisory_xact_lock(734843,43)')
    if (await isChronicDehydration76Complete(db)) return 'already-applied'
    assertChronicDehydration76Environment()
    const {rows: courses} = await db.query('SELECT * FROM courses WHERE slug=ANY($1::varchar[]) FOR UPDATE', [[chronicDehydrationSlug, 'chronic-dehydration-1']])
    if (courses.length !== 1) throw new Error('TASKS76_COURSE_MISSING_OR_DUPLICATE')
    const course = courses[0]
    const {rows: lessons} = await db.query('SELECT * FROM lessons WHERE course_id=$1 ORDER BY position ASC FOR UPDATE', [course.id])
    assertChronicDehydration76Positions(lessons.map(lesson => Number(lesson.position)))
    // Snapshot full rows, including bodies, video URLs and every protected field.
    // This is the first mutation. A conflict is never overwritten.
    await db.query(`INSERT INTO course_release_backups(release_key,course_snapshot,lesson_snapshots)
      VALUES($1,$2::jsonb,$3::jsonb)`, [releaseKey,JSON.stringify(course),JSON.stringify(lessons)])
    if (course.title === 'קורס 1: התייבשות כרונית') await db.query('UPDATE courses SET title=$2,updated_at=now() WHERE id=$1', [course.id,'התייבשות כרונית'])
    else if (course.title !== 'התייבשות כרונית') throw new Error('TASKS76_COURSE_TITLE_DRIFT')
    for (const [index, lesson] of lessons.entries()) {
      const body = releaseLessonBody(lesson.body, index + 1)
      if (!isDeepStrictEqual(body,lesson.body)) await db.query('UPDATE lessons SET body=$3::jsonb,updated_at=now() WHERE course_id=$1 AND position=$2', [course.id,lesson.position,JSON.stringify(body)])
    }
    await db.query("SELECT set_config('waitlist.command','authorized',true)")
    await provisionWaterWaitlist(db)
    return 'applied'
  })
}

export async function releaseChronicDehydration76(payload: Payload) {
  return releaseChronicDehydration76OnPool(payload.db.pool)
}
