import assert from 'node:assert/strict'
import { getPayload, type PayloadRequest } from 'payload'
import config from '../payload.config'
import { studentEndpoints } from '../students/endpoints'
import { enrollStudent } from '../students/postgres'
import { intakeWebhook } from '../integrations/intake'
import { store } from '../auth/google-store'

const payload = await getPayload({config})
try {
  const course = await payload.create({collection:'courses',data:{title:'Smoove proof',slug:'smoove-proof',format:'document',state:'draft'}})
  const handler = studentEndpoints.find(endpoint => endpoint.method === 'post')!.handler
  const origin = payload.config.serverURL!
  const template = 'First Name,Last Name,Email,Mobile,Contact ID,Marketing Consent,Status,Lists\n'
  const run = async (action: string, data: string) => {
    const req = new Request(origin + '/admin/api/students', {method:'POST',
      headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({action,csv:template + data,preset:'smoove',tags:[{tag:'Pilot',slug:'smoove-proof'}]}),
    })
    return (await handler(Object.assign(req, {payload,user:{role:'admin'}}) as unknown as PayloadRequest)).json()
  }
  const row = 'Noa,Proof,smoove-proof@example.invalid,050-123-4567,fixture-42,yes,active,Pilot'
  assert.deepEqual((await run('preview',row)).rows.map(({action,enroll}: {action:string;enroll:number}) => [action,enroll]),[['create',1]])
  assert.equal((await payload.count({collection:'users',where:{email:{equals:'smoove-proof@example.invalid'}}})).totalDocs,0)
  assert.deepEqual((await run('confirm',row)).counts,{create:1,update:0,unchanged:0,enroll:1})
  assert.deepEqual((await run('confirm',row)).counts,{create:0,update:0,unchanged:1,enroll:0})
  const user = (await payload.find({collection:'users',where:{email:{equals:'smoove-proof@example.invalid'}}})).docs[0]
  assert.ok(user.marketingConsentAt)
  assert.equal(user.phone,'+972501234567')
  assert.ok('session' in await store(payload).signIn({sub:'smoove-proof-google',email:user.email,email_verified:true},null))
  await payload.update({collection:'users',id:user.id,data:{disabled:true}})
  const renamed = 'Noa,Updated,changed@example.invalid,not-a-phone,fixture-42,no,active,Pilot'
  const preview = await run('preview',renamed)
  assert.equal(preview.rows[0].action,'update')
  assert.ok(preview.rows[0].warning.includes('Smoove ID matched account ' + user.email + '. The login email stays unchanged.'))
  assert.deepEqual((await run('confirm',renamed)).counts,{create:0,update:1,unchanged:0,enroll:0})
  const get = () => payload.findByID({collection:'users',id:user.id})
  const updated = await get()
  assert.equal(updated.email,user.email)
  assert.equal(updated.disabled,true)
  assert.equal(updated.role,'learner')
  assert.equal(updated.phone,'not-a-phone')
  assert.equal(updated.googleSubject,'smoove-proof-google')
  assert.equal(updated.marketingConsentAt,user.marketingConsentAt)
  await run('confirm',renamed.replace(',no,active,',',yes,2026-01-05,'))
  assert.equal((await get()).marketingConsent,false)
  assert.equal((await get()).marketingConsentAt,null)
  const invalid = row + '\nOther,Proof,other-smoove@example.invalid,,fixture-42,yes,active,Pilot'
  assert.equal((await run('confirm',invalid)).confirmed,false)
  const conflictEmail = 'conflicting-smoove@example.invalid'
  await enrollStudent(payload.db.pool, {email:conflictEmail,name:'Conflict',courseIds:[],source:'manual'})
  const conflict = await run('preview',row.replace(user.email,conflictEmail))
  assert.match(conflict.rows[0].error,/match different accounts/)
  const generic = new Request(origin + '/admin/api/students', {method:'POST',
    headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({action:'confirm', csv:'name,email,smooveId\nTest,' + user.email + ',different-key',
      mapping:{name:0,email:1,smooveId:2}}),
  })
  const rejected = await (await handler(Object.assign(generic,{payload,user:{role:'admin'}}) as unknown as PayloadRequest)).json()
  assert.equal(rejected.confirmed,false)
  assert.match(rejected.rows[0].error,/cannot be replaced/)
  assert.equal(await intakeWebhook(payload.db.pool, Buffer.from(JSON.stringify({
    provider:'payment',externalEventId:'smoove-id-overwrite-proof',email:user.email,name:'Test',
    courseId:course.id,externalIds:{smooveId:'different-key'},
  }))), 'failed')
  assert.equal((await get()).externalIds?.smooveId,'fixture-42')
  await assert.rejects(payload.db.pool.query("UPDATE users SET external_ids_smoove_id='fixture-42' WHERE email=$1",[conflictEmail]),
    {code:'23505',constraint:'users_smoove_id_unique_idx'})
  const {rows:[membership]} = await payload.db.pool.query('SELECT count(*)::int AS count FROM enrollments WHERE course_id=$1 AND user_id=$2',[course.id,user.id])
  assert.equal(membership.count,1)
  console.log('PASS Smoove dry-run, transactional re-import, identity fallback and conflicts, consent precedence and one enrollment.')
} finally { await payload.destroy() }
