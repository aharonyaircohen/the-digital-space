import pg from 'pg'
/** Explicit pre-expansion fixture, never a production policy downgrade.
 * Owner DDL is confined to disposable loopback proof databases. Runtime tests
 * continue with the restricted connection after this reviewed fixture setup.
 */
export async function legacyOfferingFixture(input:{title:string;slug?:string;growPageUrl?:string;growPageId?:string;growExpectedSum?:number;announcedDates?:{startsAt:string;endsAt:string}}) {
 const url=new URL(process.env.PROOF_OWNER_DATABASE_URL||process.env.DATABASE_URL||'')
 const ownedLifecycle=url.pathname==='/cms_phase1'&&['55471','55472'].includes(url.port)&&!!process.env.TMPDIR?.includes('/cms-phase1-proof/')
 if(url.hostname!=='127.0.0.1'||!(['/course_hub','/google_learner_proof'].includes(url.pathname)||ownedLifecycle)||process.env.EMAIL_SENDING_ENABLED!=='false')throw Error('Legacy fixture requires an owned disposable proof database')
 const db=new pg.Client({connectionString:url.href})
 await db.connect()
 try {
  await db.query('BEGIN')
  await db.query('ALTER TABLE courses DISABLE TRIGGER offering_course_guard')
  const {rows:[course]}=await db.query<{id:number}>(`INSERT INTO courses(title,slug,format,state,commerce_verification_policy,commerce_revision,commerce_reconciled,grow_page_url,grow_page_id,grow_expected_sum,schedule_dates_announced,schedule_starts_at,schedule_ends_at)
   VALUES($1,$2,'video','draft',NULL,0,false,$3,$4,$5,$6,$7,$8) RETURNING id`,[input.title,input.slug??null,input.growPageUrl??null,input.growPageId??null,input.growExpectedSum??null,!!input.announcedDates,input.announcedDates?.startsAt??null,input.announcedDates?.endsAt??null])
  await db.query('ALTER TABLE courses ENABLE TRIGGER offering_course_guard')
  // Pin known fixture authorities; do not make ordinary new courses legacy.
  await db.query(`INSERT INTO offering_policy_history(course_id,revision,effective_at,policy,expected_price_minor,expected_page_id)
   VALUES($1,0,'-infinity','legacyGrandfathered',$2,$3)`,[course.id,input.growExpectedSum==null?null:input.growExpectedSum*100,input.growPageId??null])
  await db.query('COMMIT')
  return course
 } catch(error){await db.query('ROLLBACK');throw error} finally {await db.end()}
}
