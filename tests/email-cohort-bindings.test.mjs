import assert from 'node:assert/strict'
import test from 'node:test'
import {cohortTemplateKey} from '../emails/readiness/bindings.ts'

test('cohort template identity isolates cohorts while retaining a stable logical key', () => {
  assert.equal(cohortTemplateKey(1, 'day-1'), 'cohort-1-day-1')
  assert.notEqual(cohortTemplateKey(1, 'welcome'), cohortTemplateKey(2, 'welcome'))
  assert.equal(cohortTemplateKey(2147483647, 'a'.repeat(30)).length <= 60, true)
})
test('cohort template identity rejects missing or ambiguous identity', () => {
  for (const id of [null, undefined, 0, -1, 1.1, NaN, Infinity, 2147483648, '1']) {
    assert.throws(() => cohortTemplateKey(id, 'welcome'))
  }
  for (const key of ['', 'Welcome', 'day_1', 'welcome\n', 'x'.repeat(31), '../welcome', 'a:welcome']) {
    assert.throws(() => cohortTemplateKey(1, key))
  }
})

test('Payload schema declares every isolation FK and check before local push', async () => {
  const {pgTable,integer,text,getTableConfig}=await import('drizzle-orm/pg-core')
  const {extendDrizzleTable}=await import('@payloadcms/drizzle')
  const {cohortBindingTables,extendCohortBindingSchema}=await import('../emails/readiness/bindings.ts')
  const table=(name,fields)=>pgTable(name,fields,()=>({}))
  const tables={
    enrollments:table('enrollments',{id:integer(),course:integer('course_id'),user:integer('user_id')}),
    course_emails:table('course_emails',{id:integer(),course:integer('course_id'),key:text()}),
    email_sends:table('email_sends',{id:integer(),courseEmail:integer('course_email_id'),user:integer('user_id'),course:integer('course_id')}),
    course_cohorts:table('course_cohorts',{id:integer(),course:integer('course_id')}),
    ...cohortBindingTables,
  }
  extendCohortBindingSchema({schema:{tables},extendTable:extendDrizzleTable})
  const configs=Object.fromEntries(Object.entries(tables).map(([name,t])=>[name,getTableConfig(t)]))
  assert.deepEqual(configs.email_cohort_enrollments.foreignKeys.map(k=>k.getName()).sort(),['email_member_cohort','email_member_enrollment'])
  assert.deepEqual(configs.email_cohort_templates.foreignKeys.map(k=>k.getName()).sort(),['email_template_cohort','email_template_record'])
  assert.deepEqual(configs.email_cohort_sends.foreignKeys.map(k=>k.getName()).sort(),['email_send_member','email_send_record','email_send_template'])
  assert.deepEqual(configs.email_cohort_templates.checks.map(c=>c.name).sort(),['email_template_logical_key','email_template_qualified_key'])
  for(const name of ['enrollments','course_emails','email_sends']) assert.equal(configs[name].uniqueConstraints.length,1)
})
