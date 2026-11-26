import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { getPayload } from 'payload'
import { changeNativeProgress, readNativeProgress, requireProgressQaDatabase } from '../staging/learner-progress-native'

const db = requireProgressQaDatabase()
const {default:config} = await import('../payload.config')
const payload = await getPayload({config})
const pool = payload.db.pool
const password = randomBytes(24).toString('hex')
try {
  assert.deepEqual((await pool.query('SELECT current_database() AS name, host(inet_server_addr()) AS host')).rows[0],
    {name:db,host:'127.0.0.1'})
  const ready = await pool.query("SELECT to_regclass('public.enrollments') AS grants, to_regnamespace('learner_progress_qa') AS existing")
  assert.deepEqual(ready.rows[0],{grants:'enrollments',existing:null})
  await pool.query(await readFile(new URL('../staging/learner-progress-persistence.sql',import.meta.url),'utf8'))
  async function account(email:string, role:'admin'|'learner') {
    const user = await payload.create({collection:'users',data:{email,password,role}})
    assert.equal(user.role,role)
    const {token} = await payload.login({collection:'users',data:{email,password}})
    assert(token)
    return {id:user.id, headers:new Headers({cookie:'payload-token='+token})}
  }
  const admin = await account('progress-admin@example.invalid','admin')
  const alice = await account('progress-a@example.invalid','learner')
  const bob = await account('progress-b@example.invalid','learner')
  async function course(title:string, publish:boolean) {
    const c = await payload.create({collection:'courses',data:{title,format:'video',state:'draft'}})
    const later = await payload.create({collection:'lessons',data:{title:'Synthetic later',course:c.id,position:20,youtubeUrl:'https://youtu.be/Aa000000002'}})
    const first = await payload.create({collection:'lessons',data:{title:'Synthetic first',course:c.id,position:10,youtubeUrl:'https://youtu.be/Aa000000001'}})
    if (publish) await payload.update({collection:'courses',id:c.id,data:{state:'published'}})
    return {id:c.id,first:first.id,later:later.id}
  }
  const a = await course('Synthetic Progress A',true)
  const b = await course('Synthetic Progress B',true)
  const draft = await course('Synthetic Draft',false)
  const grant = (course:number,user:number) => payload.create({collection:'enrollments',data:{course,user}})
  const own = await grant(a.id,alice.id)
  await grant(a.id,bob.id)
  await grant(b.id,alice.id)
  await grant(draft.id,alice.id)
  const read = (headers:Headers, id=a.id) => readNativeProgress(payload,headers,id)
  const change = (headers:Headers, lessonId=a.first, command='mark',courseId=a.id) =>
    changeNativeProgress(payload,headers,{courseId,lessonId,command})
  const empty = {done:[],total:2,percent:0,target:{kind:'lesson',id:a.first}}
  assert.deepEqual(await read(alice.headers),empty)
  assert.equal(await read(admin.headers),null)
  assert.equal(await read(new Headers()),null)
  assert.equal(await read(bob.headers,b.id),null)
  assert.equal(await read(alice.headers,draft.id),null)
  assert.equal(await change(admin.headers),'unavailable')
  assert.equal(await change(alice.headers,b.first),'unavailable')
  assert.equal(await change(alice.headers,draft.first,'mark',draft.id),'unavailable')
  assert.equal(await change(alice.headers,a.first,'skip'),'unavailable')
  assert.deepEqual(await Promise.all([change(alice.headers),change(alice.headers)]),['marked','marked'])
  assert.deepEqual(await read(alice.headers),{done:[a.first],total:2,percent:50,target:{kind:'lesson',id:a.later}})
  assert.deepEqual(await read(bob.headers),empty)
  assert.equal((await read(alice.headers,b.id))?.percent,0)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM learner_progress_qa.completion')).rows[0].n,1)
  assert.equal(await change(alice.headers,a.first,'unmark'),'unmarked')
  assert.equal(await change(alice.headers,a.first,'unmark'),'unmarked')
  assert.deepEqual(await read(alice.headers),empty)
  assert.equal(await change(alice.headers),'marked')
  await payload.delete({collection:'enrollments',id:own.id})
  assert.equal(await read(alice.headers),null)
  assert.equal(await change(alice.headers),'unavailable')
  const replacement = await grant(a.id,alice.id)
  assert.notEqual(replacement.id,own.id)
  assert.deepEqual(await read(alice.headers),empty)
  assert.deepEqual(await read(bob.headers),empty)
  assert.equal((await read(alice.headers,b.id))?.percent,0)
  console.log('PASS real native Payload progress: synthetic session scope, explicit commands, same course and cross-course isolation, revoke and regrant')
} finally { await pool.end() }
