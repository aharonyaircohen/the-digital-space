import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'
import {getPayload} from 'payload'
import config from '../payload.config'
import {catalogSeed,menuSeeds,catalogMetadataSeed} from '../site/seed'
import {journeySeedCopy} from '../site/journey'
import {masaCopy,masaSlug} from '../waitlist/masa-copy'
import {masaRegistrationSeedSQL} from '../waitlist/masa-seed'
import {up,down} from '../migrations/20261229_180000_masa_free_registration'
import {up as scheduleUp,down as scheduleDown} from '../migrations/20261229_190000_payment_schedule_rule'
import {verifyMasaCatalogMigration} from './helpers/masa-catalog-migration'
import {readOffering} from '../offering/store'
import {resolveCourseOffering} from '../offering/domain'
import {command,exportCsv,saveConfiguration,submit} from '../waitlist/postgres'
import {parseCourseSubmission} from '../waitlist/course-profile'
import type {MigrateUpArgs,MigrateDownArgs} from '@payloadcms/db-postgres'
const url=new URL(process.env.DATABASE_URL||'')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55494');assert.equal(url.pathname,'/task114');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const payload=await getPayload({config})
try {
  const db=payload.db.pool
  assert.equal((await payload.count({collection:'users'})).totalDocs,0,'fresh fixture required')
  const password=randomBytes(24).toString('hex')
  const admin=await payload.create({collection:'users',data:{name:'Local QA',email:'admin@example.invalid',password,role:'admin',testUser:true,disabled:false}})
  const options={user:admin,overrideAccess:false}
  const learner=await payload.create({collection:'users',...options,data:{name:'Local learner',email:'learner@example.invalid',password,role:'learner',testUser:true,disabled:false}})
  const course=await payload.create({collection:'courses',...options,data:{title:'מסע בנשימה',slug:masaSlug,format:'document',state:'draft',landing:{enabled:true,published:true,template:'legacyJourney',heroTitle:'מסע בנשימה',lead:masaCopy.intro}}})
  // Match the deployed insert-only seed layout: the editorial card is NOT the
  // registration course and has neither its policy nor its payment schedule.
  const card=await payload.create({collection:'courses',...options,data:{title:'מסע בנשימה',slug:'site-catalog-masa',format:'document',state:'draft',catalog:{display:'comingSoon',title:'מסע בנשימה',description:masaCopy.description,href:'/courses/masa-banishima',image:'/images/social/brand-default.jpg',formatLabel:masaCopy.details,statusLabel:'הרשמה לרשימת ההמתנה למחזור הבא',buttonLabel:'עדכנו אותי כשההרשמה נפתחת'}}})
  // A real water destination exists locally: Masa must still link back to itself.
  const water=await payload.create({collection:'courses',...options,data:{title:'Local water fixture',slug:'chronic-dehydration',format:'document',state:'draft',catalog:{...catalogMetadataSeed[1],image:'/images/social/brand-default.jpg'}}})
  await payload.create({collection:'lessons',...options,data:{course:water.id,title:'Local last lesson',position:1,state:'draft'}})
  await payload.create({collection:'site-journeys',...options,data:{slug:masaSlug,copy:journeySeedCopy,_status:'published'}})
  const localize=<T>(value:T):T=>JSON.parse(JSON.stringify(value).replace(/https:\/\/images\.(?:unsplash|pexels)\.com\/[^"\s]+/g,'/images/social/brand-default.jpg'))
  await payload.create({collection:'site-pages',...options,data:localize(catalogSeed)})
  for(const data of menuSeeds)await payload.create({collection:'site-menus',...options,data})
  await command(db,connection=>connection.query(`INSERT INTO course_waitlist_entries(course_id,full_name,phone_normalized,first_source,requested_at,status_changed_at,request_wording_version) VALUES($1,'Legacy phone-only','+12025550114','direct',now(),now(),'legacy')`,[course.id]))
  const before=(await db.query('SELECT * FROM course_waitlist_entries ORDER BY id')).rows
  // Execute the actual versioned up/down entry points against PostgreSQL.
  const {drizzle}=await import('drizzle-orm/node-postgres')
  const migrationConnection=await db.connect()
  const migrationDb=drizzle(migrationConnection)
  await migrationConnection.query('BEGIN')
  try {await up({db:migrationDb} as unknown as MigrateUpArgs);await scheduleUp({db:migrationDb} as unknown as MigrateUpArgs);await migrationConnection.query('COMMIT')}catch(error){await migrationConnection.query('ROLLBACK');throw error}finally{migrationConnection.release()}
  assert.deepEqual((await db.query('SELECT * FROM course_waitlist_entries ORDER BY id')).rows,before)
  await down({db:migrationDb} as unknown as MigrateDownArgs)
  await scheduleDown({db:migrationDb} as unknown as MigrateDownArgs)
  assert.equal((await readOffering(db,masaSlug))?.schedule?.paymentRequiresDates,true)
  assert.equal((await readOffering(db,'chronic-dehydration'))?.schedule?.paymentRequiresDates,false)
  assert.deepEqual((await db.query('SELECT * FROM course_waitlist_entries ORDER BY id')).rows,before)
  await verifyMasaCatalogMigration(payload,card.id)
  const csv=await exportCsv(db,{course:course.id,limit:100,status:'all'},admin.id)
  assert.ok(csv.includes('Legacy phone-only'));assert.ok(csv.includes('+12025550114'));assert.ok(csv.includes('email_normalized'));assert.ok(csv.includes('created_at'))
  // Model an older nullable contact schema without weakening the application schema.
  await db.query('CREATE SCHEMA task114_legacy')
  await db.query(`CREATE TABLE task114_legacy.courses (LIKE public.courses INCLUDING DEFAULTS);
    INSERT INTO task114_legacy.courses SELECT * FROM public.courses;
    CREATE TABLE task114_legacy.course_registration_policies (LIKE public.course_registration_policies INCLUDING ALL);
    CREATE TABLE task114_legacy.course_waitlist_configurations (LIKE public.course_waitlist_configurations INCLUDING ALL);
    CREATE TABLE task114_legacy.course_waitlist_entries(id integer,full_name varchar,email_normalized varchar,phone_normalized varchar);
    INSERT INTO task114_legacy.course_waitlist_entries VALUES(114,NULL,NULL,'+12025550115');`)
  const connection=await db.connect()
  try {
    await connection.query('BEGIN');await connection.query('SET LOCAL search_path=task114_legacy,public')
    const old=(await connection.query('SELECT * FROM course_waitlist_entries')).rows
    await connection.query(masaRegistrationSeedSQL())
    assert.deepEqual((await connection.query('SELECT * FROM course_waitlist_entries')).rows,old)
    await connection.query('COMMIT')
  } finally {connection.release()}
  // Actual row projection preserves the opt-in rule, and unrelated legacy commerce.
  const legacy=await payload.create({collection:'courses',...options,data:{title:'Local legacy commerce',slug:'local-legacy-commerce',format:'document',state:'draft'}})
  await db.query(`UPDATE courses SET commerce_price_minor=36000,commerce_currency='ILS',commerce_grow_page_url='https://pay.grow.link/test',commerce_grow_page_id='fixture',commerce_reconciled=true,commerce_registration_mode='open',commerce_verification_policy='intentRequired',landing_enabled=true,landing_published=true,landing_consent_revision='approved' WHERE id=$1`,[legacy.id])
  assert.equal(resolveCourseOffering((await readOffering(db,'local-legacy-commerce'))!,new Date(),{correlationReady:true}).checkoutReady,true)
  const masaOffering=(await readOffering(db,masaSlug))!
  assert.equal(resolveCourseOffering({...masaOffering,waitlistPolicy:null,commerce:{...masaOffering.commerce,registrationMode:'open'}}).readinessErrors.includes('payment_date_required'),true)
  // Configuration command persists 0/1/2 stages, preserving older clients' optional metadata.
  for(const count of [0,1,2]){
    const old=(await db.query('SELECT * FROM course_waitlist_configurations WHERE course_id=$1',[course.id])).rows[0]
    await saveConfiguration(db,course.id,admin.id,{headline:old.headline,shortDescription:old.short_description,confirmationMessage:old.confirmation_message,wordingVersion:old.wording_version,priceStages:masaCopy.stages.slice(0,count),expectedRevision:Number(old.revision)})
    assert.equal((await db.query('SELECT price_stages FROM course_waitlist_configurations WHERE course_id=$1',[course.id])).rows[0].price_stages.length,count)
  }
  await submit(db,masaSlug,parseCourseSubmission(masaSlug,{fullName:'=1+1',email:'formula@example.invalid'}))
  assert.ok((await exportCsv(db,{course:course.id,limit:100},admin.id)).includes("'=1+1"))
  assert.equal((await db.query('SELECT count(*)::int n FROM email_sends')).rows[0].n,0)
  await writeFile(process.env.TASK114_FIXTURES || '/tmp/task114-proof/fixtures.json',JSON.stringify({courseId:course.id,admin:{email:admin.email,password},learner:{email:learner.email,password},legacyPreserved:true,nullableLegacyPreserved:true,migrationUpDown:true,oldCatalogMigration:true}))
  console.log('PASS actual migration up/down; phone-only + nullable legacy preserved; CSV; stages command 0/1/2; zero email sends')
} finally {await payload.destroy()}
