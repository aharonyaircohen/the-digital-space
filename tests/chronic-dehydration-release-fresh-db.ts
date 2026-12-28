import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {getPayload} from 'payload'
import config from '../payload.config'
import {seedChronicDehydration} from '../deployment/seed-chronic-dehydration.ts'
import {releaseChronicDehydration76OnPool} from '../deployment/release-chronic-dehydration-76.ts'
import {loadChronicDehydrationPlan} from '../deployment/chronic-dehydration-source.mjs'
const url=new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55477');assert.equal(url.pathname,'/t76_release_fresh')
assert.equal(process.env.APP_ENV,'local')
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false');assert.equal(process.env.WAITLIST_CONVERSION_ENABLED,'false')
const payload=await getPayload({config}),pool=payload.db.pool
try {
  assert.match((await pool.query('SHOW server_version')).rows[0].server_version,/^16\./)
  assert.equal((await pool.query('SELECT count(*)::int n FROM courses')).rows[0].n,0)
  await pool.query(readFileSync(new URL('../deployment/chronic-dehydration-76-backup.sql',import.meta.url),'utf8'))
  await pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),100);SELECT setval(pg_get_serial_sequence('lessons','id'),100)")
  Object.assign(process.env,{APP_ENV:'production',SERVER_URL:'https://gameofcreation.tech',NEXT_PUBLIC_SERVER_URL:'https://gameofcreation.tech'})
  const seeded=await seedChronicDehydration(payload,{release76:true})
  assert.equal(seeded.courses,1);assert.equal(seeded.lessons,10);assert.equal(seeded.enrollments,0)
  const before=(await pool.query('SELECT * FROM lessons ORDER BY position')).rows
  const source=loadChronicDehydrationPlan()
  assert.deepEqual(before.map(row=>Number(row.position)),[1,2,3,4,5,6,7,8,9,10])
  assert.deepEqual(before.map(row=>row.youtube_url),source.units.map(unit=>unit.youtubeUrl))
  assert.equal(await releaseChronicDehydration76OnPool(pool),'applied')
  const snapshot=async()=>(await pool.query(`SELECT
    (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM courses c) courses,
    (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM lessons l) lessons,
    (SELECT jsonb_agg(to_jsonb(b)) FROM course_release_backups b) backups`)).rows[0]
  const completed=await snapshot()
  await seedChronicDehydration(payload,{release76:true})
  assert.equal(await releaseChronicDehydration76OnPool(pool),'already-applied')
  assert.deepEqual(await snapshot(),completed)
  assert.deepEqual(completed.backups[0].lesson_snapshots,JSON.parse(JSON.stringify(before)))
  for(let i=0;i<10;i++) {
    const {body:oldBody,updated_at:oldTime,...oldProtected}=before[i]
    const {body:newBody,updated_at:newTime,...newProtected}=(await pool.query('SELECT * FROM lessons ORDER BY position')).rows[i]
    assert.deepEqual(newProtected,oldProtected)
    void oldBody;void newBody;void oldTime;void newTime
  }
  // Owned production-layout fixture: replay preserves every persisted position.
  const positions=[5,10,20,30,40,50,60,70,80,100]
  for(let i=0;i<10;i++)await pool.query('UPDATE lessons SET position=$2 WHERE id=$1',[before[i].id,positions[i]])
  const legacy=await snapshot()
  await seedChronicDehydration(payload,{release76:true})
  assert.equal(await releaseChronicDehydration76OnPool(pool),'already-applied')
  assert.deepEqual(await snapshot(),legacy)
  await pool.query('UPDATE lessons SET position=999 WHERE id=$1',[before[9].id])
  const invalid=await snapshot()
  await assert.rejects(seedChronicDehydration(payload,{release76:true}),/TASKS76_LESSON_POSITIONS_INVALID/)
  assert.deepEqual(await snapshot(),invalid)
  console.log('PASS PostgreSQL 16 actual production sequence: fresh seed -> release -> seed/release replay; videos/protected fields preserved; existing production layout preserved; unknown layout rejects before inserts')
} finally {await payload.destroy()}
