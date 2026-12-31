import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {getPayload} from 'payload'
import config from '../payload.config'
import {releaseChronicDehydration76OnPool, releaseKey} from '../deployment/release-chronic-dehydration-76.ts'
import {seedChronicDehydration} from '../deployment/seed-chronic-dehydration.ts'
import {chronicDehydrationCopy as copy} from '../site/chronic-dehydration-draft-copy.ts'

const url = new URL(process.env.DATABASE_URL!)
assert.equal(url.hostname,'127.0.0.1'); assert.equal(url.port,'55477'); assert.ok(['/t76_release','/t76_release_existing2'].includes(url.pathname))
assert.equal(process.env.APP_ENV,'local')
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false'); assert.equal(process.env.WAITLIST_CONVERSION_ENABLED,'false')
const payload = await getPayload({config}), pool = payload.db.pool
try {
  assert.match((await pool.query('SHOW server_version')).rows[0].server_version,/^16\./)
  await pool.query(readFileSync(new URL('../deployment/chronic-dehydration-76-backup.sql',import.meta.url),'utf8'))
  assert.equal((await pool.query('SELECT count(*)::int n FROM courses')).rows[0].n,0,'fresh disposable database required')
  await pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),100); SELECT setval(pg_get_serial_sequence('lessons','id'),100)")
  const {rows:[course]} = await pool.query("INSERT INTO courses(title,slug,format,state) VALUES($1,'chronic-dehydration','video','published') RETURNING *",['קורס 1: התייבשות כרונית'])
  await pool.query("INSERT INTO courses(title,slug,format,state) VALUES('Owned unrelated','unrelated','document','draft')")
  const fixtures = JSON.parse(readFileSync(new URL('./fixtures/chronic-dehydration-76.json',import.meta.url),'utf8'))
  const positions = [5,10,20,30,40,50,60,70,80,100]
  for (let logical=1;logical<=10;logical++) {
    const position = positions[logical-1]
    const body=fixtures.find((f: {position: number})=>f.position===logical)?.before ?? {root:{children:[{type:'paragraph',children:[{type:'text',text:'Resource only'}]}]}}
    await pool.query(`INSERT INTO lessons(course_id,title,position,body,youtube_url,state,publish_at)
      VALUES($1,$2,$3,$4::jsonb,$5,'published','2026-01-01T00:00:00Z')`,[course.id,'Persisted title '+logical,position,JSON.stringify(body),logical===10?null:'https://youtu.be/owned-video-'+position])
  }
  const before = (await pool.query('SELECT * FROM lessons WHERE course_id=$1 ORDER BY position',[course.id])).rows
  const unrelated = (await pool.query("SELECT * FROM courses WHERE slug='unrelated'")).rows[0]
  // Database-level assertion: every source mutation must already have its snapshot.
  await pool.query(`CREATE FUNCTION assert_tasks76_backup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NOT EXISTS(SELECT 1 FROM course_release_backups WHERE release_key='tasks76-prod-2026-12-28') THEN RAISE EXCEPTION 'mutation before backup'; END IF;
    RETURN NEW; END $$;
    CREATE TRIGGER assert_backup BEFORE UPDATE ON courses FOR EACH ROW EXECUTE FUNCTION assert_tasks76_backup();
    CREATE TRIGGER assert_backup BEFORE UPDATE ON lessons FOR EACH ROW EXECUTE FUNCTION assert_tasks76_backup()`)
  Object.assign(process.env,{APP_ENV:'production',SERVER_URL:'https://gameofcreation.tech',NEXT_PUBLIC_SERVER_URL:'https://gameofcreation.tech'})
  await seedChronicDehydration(payload,{release76:true})
  assert.deepEqual((await pool.query('SELECT * FROM lessons WHERE course_id=$1 ORDER BY position',[course.id])).rows,before)
  // Force a late failure after course/lesson updates: transaction must roll all of them back.
  await pool.query(`CREATE FUNCTION reject_tasks76_provision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'owned late failure'; END $$;
    CREATE TRIGGER reject_provision BEFORE INSERT ON course_waitlist_configurations FOR EACH ROW EXECUTE FUNCTION reject_tasks76_provision()`)
  await assert.rejects(releaseChronicDehydration76OnPool(pool),/owned late failure/)
  assert.equal((await pool.query('SELECT count(*)::int n FROM course_release_backups')).rows[0].n,0)
  assert.equal((await pool.query('SELECT title FROM courses WHERE id=$1',[course.id])).rows[0].title,course.title)
  assert.deepEqual((await pool.query('SELECT * FROM lessons WHERE course_id=$1 ORDER BY position',[course.id])).rows,before)
  assert.equal((await pool.query("SELECT count(*)::int n FROM courses WHERE slug='mayim-marvim'")).rows[0].n,0)
  await pool.query('DROP TRIGGER reject_provision ON course_waitlist_configurations')
  const outcomes = await Promise.all([releaseChronicDehydration76OnPool(pool),releaseChronicDehydration76OnPool(pool)])
  assert.deepEqual(outcomes.sort(),['already-applied','applied'])
  const {rows:[backup]} = await pool.query('SELECT * FROM course_release_backups WHERE release_key=$1',[releaseKey])
  assert.deepEqual(backup.course_snapshot,JSON.parse(JSON.stringify(course)))
  assert.deepEqual(backup.lesson_snapshots,JSON.parse(JSON.stringify(before)))
  assert.equal((await pool.query('SELECT title FROM courses WHERE id=$1',[course.id])).rows[0].title,'התייבשות כרונית')
  const after = (await pool.query('SELECT * FROM lessons WHERE course_id=$1 ORDER BY position',[course.id])).rows
  for (let i=0;i<10;i++) {
    const {body: oldBody,updated_at: oldTime,...oldProtected}=before[i]
    const {body: newBody,updated_at: newTime,...newProtected}=after[i]
    assert.deepEqual(newProtected,oldProtected,'all non-body fields including youtubeUrl preserved')
    const fixture=fixtures.find((f: {position: number})=>f.position===i+1)
    assert.deepEqual(newBody,fixture?.after ?? oldBody)
    void oldTime; void newTime
  }
  const {rows:[water]} = await pool.query("SELECT * FROM courses WHERE slug='mayim-marvim'")
  assert.equal(water.title,copy['waitlist.courseTitle']); assert.equal(water.state,'draft'); assert.equal(water.format,'document')
  assert.equal(water.catalog_display,'hidden'); assert.equal(water.interest_form_open,false)
  assert.equal(water.landing_enabled,true); assert.equal(water.landing_published,true)
  assert.equal(water.commerce_registration_mode,'interest'); assert.equal(water.commerce_currency,'ILS')
  const {rows:[configuration]} = await pool.query('SELECT * FROM course_waitlist_configurations WHERE course_id=$1',[water.id])
  assert.equal(configuration.wording_version,releaseKey)
  assert.equal(configuration.headline,copy['waitlist.headline']); assert.equal(configuration.short_description,copy['waitlist.description'])
  assert.equal(configuration.confirmation_message,copy['waitlist.confirmation']); assert.equal(configuration.estimated_price_label,copy['waitlist.price'])
  assert.equal((await pool.query('SELECT mode FROM course_registration_policies WHERE course_id=$1',[water.id])).rows[0].mode,'waitlist')
  assert.deepEqual((await pool.query("SELECT * FROM courses WHERE slug='unrelated'")).rows[0],unrelated)
  const snapshot = async () => (await pool.query(`SELECT (SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM courses c) courses,
    (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM lessons l) lessons,
    (SELECT jsonb_agg(to_jsonb(w) ORDER BY id) FROM course_waitlist_configurations w) configurations,
    (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM course_registration_policies p) policies`)).rows[0]
  const completed = await snapshot()
  // Completed releases remain read-only after the launch flags are enabled.
  Object.assign(process.env, {EMAIL_SENDING_ENABLED: 'true', WAITLIST_CONVERSION_ENABLED: 'true'})
  await seedChronicDehydration(payload,{release76:true})
  assert.equal(await releaseChronicDehydration76OnPool(pool),'already-applied')
  assert.deepEqual(await snapshot(),completed)
  const editor=await pool.connect()
  try {
    await editor.query("BEGIN; SELECT set_config('waitlist.command','authorized',true)")
    await editor.query("UPDATE course_waitlist_configurations SET wording_version='later-editorial',revision=revision+1 WHERE course_id=$1",[water.id])
    await editor.query("UPDATE course_registration_policies SET mode='closed',revision=revision+1 WHERE course_id=$1",[water.id])
    await editor.query('COMMIT')
  } finally {editor.release()}
  const edited=await snapshot()
  await releaseChronicDehydration76OnPool(pool)
  assert.deepEqual(await snapshot(),edited)
  await assert.rejects(pool.query("UPDATE course_release_backups SET created_at=now()"),/append-only/)
  await assert.rejects(pool.query('DELETE FROM course_release_backups'),/append-only/)
  await assert.rejects(pool.query('TRUNCATE course_release_backups'),/append-only/)
  assert.equal((await pool.query('SELECT count(*)::int n FROM course_release_backups')).rows[0].n,1)
  for (const table of ['email_sends','domain_events','enrollments']) assert.equal((await pool.query(`SELECT count(*)::int n FROM ${table}`)).rows[0].n,0)
  console.log('PASS PostgreSQL 16: backup before mutation; rollback; exact title/body/link/waitlist; protected fields; concurrent and repeated idempotency; editorial preservation; append-only; zero email/job/enrollment writes')
} finally {await payload.destroy()}
