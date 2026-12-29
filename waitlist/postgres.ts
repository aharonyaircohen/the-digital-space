import {inTransaction, type Pool, type Connection} from '../database/transaction.ts'
import {offeringFromRow, approvedPolicy} from '../offering/store.ts'
import {resolveCourseOffering} from '../offering/domain.ts'
import {requireActivation, WaitlistError, reportingSQL} from './policy.ts'
import {configurationSchema, type Submission, modeSchema, statusSchema, cohortSchema, filterSchema} from './schema.ts'
import {waitlistCourseAllowed, validateCourseSubmission} from './course-profile.ts'
import {rateToken} from './rate.ts'
import {encodeCsv} from '../shared/csv.ts'
import type {z} from 'zod'

export async function command<T>(pool: Pool, work: (db: Connection) => Promise<T>) {
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='8s'; SELECT set_config('waitlist.command','authorized',true)")
    return work(db)
  })
}
async function lockCourse(db: Connection, courseId: number) {
  const {rows:[row]} = await db.query('SELECT * FROM courses WHERE id=$1 FOR UPDATE',[courseId])
  if (!row) throw new WaitlistError(404,'course_unavailable')
  return row
}
export async function audit(db: Connection, actor: number, courseId: number | null, kind: string, details: unknown) {
  await db.query('INSERT INTO waitlist_command_audit(actor_id,course_id,kind,details) VALUES($1,$2,$3,$4)',[actor,courseId,kind,JSON.stringify(details)])
}
export function available(row: Record<string,unknown>) {
  return !row.archived_at && !row.registration_paused && row.landing_enabled === true && row.landing_published === true && process.env.OFFERING_CHECKOUT_CLOSED !== 'true'
}
export async function coursePolicy(db: Pick<Pool,'query'>, id: number) {
  const {rows:[policy]} = await db.query('SELECT * FROM course_registration_policies WHERE course_id=$1',[id])
  return policy ?? null
}
export async function publicCourse(pool: Pool, slug: string, cohortKey?: string) {
  requireActivation()
  if (!waitlistCourseAllowed(slug)) return null
  const {rows:[course]} = await pool.query(`SELECT c.id,c.title,c.slug,c.archived_at,c.registration_paused,c.landing_enabled,c.landing_published,p.mode
    FROM courses c JOIN course_registration_policies p ON p.course_id=c.id WHERE c.slug=$1`,[slug])
  if (!course || !available(course)) return null
  const {rows:[config]} = await pool.query(`SELECT headline,short_description,estimated_price_label,confirmation_message,cohort_label,wording_version,price_stages,form_hint,submit_note FROM course_waitlist_configurations WHERE course_id=$1`,[course.id])
  if (!config) return null
  const {rows:cohorts} = await pool.query('SELECT key,label,mode FROM course_cohorts WHERE course_id=$1 ORDER BY id',[course.id])
  const selected = cohortKey ? cohorts.find(c=>c.key===cohortKey) : undefined
  if (cohortKey && !selected) return null
  return {id:course.id as number,title:String(course.title),slug:String(course.slug),mode:String(selected?.mode ?? course.mode),config,cohorts:cohorts.map(c=>({key:String(c.key),label:String(c.label)})),cohortLabel:selected?.label as string | undefined}
}
export async function submit(pool: Pool, slug: string, input: Submission, referrerOrigin: string | null = null) {
  requireActivation()
  validateCourseSubmission(slug, input)
  for (let attempt=0;attempt<3;attempt++) {
    try {
      return await command(pool, async db => {
        // Course lock precedes policy/cohort/contact locks for all commands.
        const {rows:[course]} = await db.query('SELECT * FROM courses WHERE slug=$1 FOR SHARE',[slug])
        if (!course || !available(course)) throw new WaitlistError(404,'course_unavailable')
        const {rows:[policy]} = await db.query('SELECT * FROM course_registration_policies WHERE course_id=$1 FOR SHARE',[course.id])
        const {rows:[config]} = await db.query('SELECT wording_version FROM course_waitlist_configurations WHERE course_id=$1 FOR SHARE',[course.id])
        let cohort
        if (input.cohortKey) {
          const result = await db.query('SELECT id,mode FROM course_cohorts WHERE course_id=$1 AND key=$2 FOR SHARE',[course.id,input.cohortKey])
          cohort=result.rows[0]
          if (!cohort) throw new WaitlistError(422,'invalid_cohort')
        }
        if (!policy || !config || (cohort?.mode ?? policy.mode)!=='waitlist') throw new WaitlistError(409,'mode_changed')
        for (const key of [input.email,input.phone].filter((v):v is string=>!!v).map(v=>rateToken('dedup',String(course.id)+':'+v)).sort()) {
          await db.query('SELECT pg_advisory_xact_lock(317032,hashtext($1))',[key])
        }
        const {rows:matches} = await db.query('SELECT id FROM course_waitlist_entries WHERE course_id=$1 AND (email_normalized=$2 OR phone_normalized=$3)',[course.id,input.email,input.phone])
        if (matches.length>1) console.info('[waitlist] contact_collision')
        if (matches.length) return // Includes collision and suppressed statuses. Never mutate.
        const {rows:[entry]} = await db.query(`INSERT INTO course_waitlist_entries(course_id,cohort_id,full_name,email_normalized,phone_normalized,first_source,
          utm_source,utm_medium,utm_campaign,utm_term,utm_content,referrer_origin,requested_at,status_changed_at,request_wording_version)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now(),now(),$13) RETURNING id`,
        [course.id,cohort?.id??null,input.fullName,input.email,input.phone,input.source,input.utmSource||null,input.utmMedium||null,input.utmCampaign||null,input.utmTerm||null,input.utmContent||null,referrerOrigin,config.wording_version])
        await db.query("INSERT INTO course_waitlist_status_events(entry_id,to_status,reason,service_actor,occurred_at) VALUES($1,'waiting','course_request','public_submit',now())",[entry.id])
      })
    } catch (error) {
      if ((error as {code?:string}).code==='23505' && attempt<2) continue
      throw error
    }
  }
}
export async function saveConfiguration(pool: Pool, courseId: number, actor: number, raw: unknown) {
  const input = configurationSchema.parse(raw)
  return command(pool, async db => {
    await lockCourse(db,courseId)
    const {rows:[old]} = await db.query('SELECT * FROM course_waitlist_configurations WHERE course_id=$1 FOR UPDATE',[courseId])
    if (Number(old?.revision ?? 0)!==input.expectedRevision) throw new WaitlistError(409,'stale_revision')
    const values=[courseId,input.headline,input.shortDescription,input.estimatedPriceLabel??null,input.confirmationMessage,input.cohortLabel??null,input.wordingVersion,JSON.stringify(input.priceStages ?? old?.price_stages ?? []),input.formHint === undefined ? old?.form_hint ?? null : input.formHint,input.submitNote === undefined ? old?.submit_note ?? null : input.submitNote]
    const {rows:[config]}=await db.query(`INSERT INTO course_waitlist_configurations(course_id,headline,short_description,estimated_price_label,confirmation_message,cohort_label,wording_version,price_stages,form_hint,submit_note)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(course_id) DO UPDATE SET headline=$2,short_description=$3,estimated_price_label=$4,confirmation_message=$5,cohort_label=$6,wording_version=$7,price_stages=$8,form_hint=$9,submit_note=$10,revision=course_waitlist_configurations.revision+1,updated_at=now() RETURNING revision`,values)
    await audit(db,actor,courseId,'configuration',{revision:Number(config.revision)})
    return {revision:Number(config.revision)}
  })
}
export async function createCohort(pool: Pool, courseId: number, actor: number, raw: unknown) {
  const input=cohortSchema.parse(raw)
  try {new Intl.DateTimeFormat('he-IL',{timeZone:input.timeZone})} catch {throw new WaitlistError(422,'invalid_timezone')}
  return command(pool,async db=> {
    await lockCourse(db,courseId)
    const {rows:[row]}=await db.query('INSERT INTO course_cohorts(course_id,key,label,starts_at,time_zone,delivery_type) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,revision',[courseId,input.key,input.label,input.startsAt??null,input.timeZone,input.deliveryType])
    await audit(db,actor,courseId,'cohort_created',{id:row.id})
    return row
  })
}
export async function setMode(pool: Pool, courseId: number, actor: number, raw: unknown) {
  return command(pool, db => setModeOnConnection(db, courseId, actor, raw))
}
/** Validated transition on the caller's transaction, including readiness and projections. */
export async function setModeOnConnection(db: Connection, courseId: number, actor: number, raw: unknown) {
  const input=modeSchema.parse(raw)
    const row=await lockCourse(db,courseId)
    if(process.env.WAITLIST_CONVERSION_ENABLED==='true' && (await db.query('SELECT id FROM registration_offerings WHERE course_id=$1',[courseId])).rows.length)throw new WaitlistError(409,'use_conversion_commands')
    const {rows:[policy]}=await db.query('SELECT * FROM course_registration_policies WHERE course_id=$1 FOR UPDATE',[courseId])
    let target=policy
    if (input.cohortId) {
      if (!policy) throw new WaitlistError(409,'course_policy_required')
      const {rows:[cohort]}=await db.query('SELECT * FROM course_cohorts WHERE id=$1 AND course_id=$2 FOR UPDATE',[input.cohortId,courseId])
      if (!cohort) throw new WaitlistError(422,'invalid_cohort')
      target=cohort
    }
    if (Number(target?.revision??0)!==input.expectedRevision) throw new WaitlistError(409,'stale_revision')
    if (input.mode!=='closed') {
      requireActivation()
      if (!available(row)) throw new WaitlistError(409,'course_unavailable')
    }
    if (input.mode==='waitlist') {
      const {rows:[config]}=await db.query('SELECT * FROM course_waitlist_configurations WHERE course_id=$1 FOR SHARE',[courseId])
      if (!config) throw new WaitlistError(409,'configuration_required')
    }
    const projection=input.mode==='waitlist'?'interest':input.mode==='open'?((row.commerce_registration_mode==='scheduled'||(row.commerce_opens_at&&row.commerce_closes_at))?'scheduled':'open'):'closed'
    if (input.mode==='open') {
      const candidate=offeringFromRow({...row,commerce_registration_mode:projection})
      const resolved=resolveCourseOffering(candidate)
      // A scheduled offering may be valid before its start; validate readiness separately.
      const readiness=resolveCourseOffering({...candidate,commerce:{...candidate.commerce,registrationMode:'open'}})
      const consent=candidate.landing.consentRevision && await approvedPolicy(db,candidate.landing.consentRevision,'consent')
      const screening=!candidate.landing.screeningPolicy || await approvedPolicy(db,candidate.landing.screeningPolicy,'screening')
      if (readiness.state!=='open'||!consent||!screening||resolved.readinessErrors.includes('invalid_registration_interval')) throw new WaitlistError(409,'checkout_not_ready')
      if (input.cohortId && policy.mode!=='open') throw new WaitlistError(409,'course_checkout_closed')
    }
    if (input.cohortId) {
      await db.query('UPDATE course_cohorts SET mode=$2,revision=revision+1,updated_at=now() WHERE id=$1',[input.cohortId,input.mode])
    } else {
      await db.query(`INSERT INTO course_registration_policies(course_id,mode) VALUES($1,$2) ON CONFLICT(course_id) DO UPDATE SET mode=$2,revision=course_registration_policies.revision+1,updated_at=now()`,[courseId,input.mode])
      await db.query('UPDATE courses SET commerce_registration_mode=$2,interest_form_open=false,updated_at=now() WHERE id=$1',[courseId,projection])
    }
    await audit(db,actor,courseId,'mode',{from:target?.mode??null,to:input.mode,cohortId:input.cohortId??null,revision:input.expectedRevision+1})
    return {revision:input.expectedRevision+1,mode:input.mode}
 }
export async function setStatus(pool: Pool, entryId: number, actor: number, raw: unknown) {
  const input=statusSchema.parse(raw)
  return command(pool,async db => {
    const exclusion=reportingSQL('e')
    const {rows:[entry]}=await db.query(`SELECT e.* FROM course_waitlist_entries e WHERE ${exclusion.text} AND e.id=$4 FOR UPDATE`,[...exclusion.values,entryId])
    if (!entry) throw new WaitlistError(404,'entry_unavailable')
    if (Number(entry.revision)!==input.expectedRevision) throw new WaitlistError(409,'stale_revision')
    if (entry.status===input.status) return {revision:Number(entry.revision),status:entry.status}
    const allowed: Record<string,string[]>={waiting:['notified','converted','unsubscribed'],notified:['converted','unsubscribed'],converted:['unsubscribed'],unsubscribed:['waiting']}
    const reasons={waiting:'verified_renewal',notified:'approved_notification',converted:'verified_enrollment',unsubscribed:'verified_unsubscribe'}
    if (!allowed[entry.status]?.includes(input.status)||input.reason!==reasons[input.status]) throw new WaitlistError(422,'invalid_transition')
    if (input.status==='converted') {
      const {rows:[enrollment]}=await db.query('SELECT id FROM enrollments WHERE id=$1 AND course_id=$2 AND revoked_at IS NULL FOR SHARE',[input.enrollmentId??0,entry.course_id])
      if (!enrollment) throw new WaitlistError(422,'verified_enrollment_required')
    }
    // Any prior conversion is terminal even after suppression, so it cannot be renewed.
    if (input.status==='waiting' && entry.converted_at) throw new WaitlistError(422,'converted_terminal')
    const {rows:[result]}=await db.query(`UPDATE course_waitlist_entries SET status=$2::varchar,revision=revision+1,status_changed_at=now(),updated_at=now(),
      notified_at=CASE WHEN $2='notified' THEN coalesce(notified_at,now()) ELSE notified_at END,
      converted_at=CASE WHEN $2='converted' THEN coalesce(converted_at,now()) ELSE converted_at END,
      unsubscribed_at=CASE WHEN $2='unsubscribed' THEN coalesce(unsubscribed_at,now()) ELSE unsubscribed_at END WHERE id=$1 RETURNING revision,status`,[entryId,input.status])
    await db.query('INSERT INTO course_waitlist_status_events(entry_id,from_status,to_status,reason,actor_id,enrollment_id,occurred_at) VALUES($1,$2,$3,$4,$5,$6,now())',[entryId,entry.status,input.status,input.reason,actor,input.status==='converted'?input.enrollmentId:null])
    return {revision:Number(result.revision),status:result.status}
  })
}
export function parseFilters(params: URLSearchParams) {
  const input: Record<string,string>={}
  for (const [k,v] of params) {if (k in input) throw new WaitlistError(422,'invalid_filters');input[k]=v}
  return filterSchema.parse(input)
}
type Filters=z.output<typeof filterSchema>
function reportFilter(filters: Filters, defaultActive=false) {
  const exclusion=reportingSQL('e'),values: unknown[]=[...exclusion.values]
  let text=exclusion.text
  for (const [field,value] of [['course_id',filters.course],['cohort_id',filters.cohort],['status',filters.status]] as const) {
    if (value!==undefined && value!=='all') {values.push(value);text+=` AND e.${field}=$${values.length}`}
  }
  if (defaultActive && !filters.status) text+=" AND e.status IN ('waiting','notified')"
  return {text,values}
}
export async function entries(pool: Pool, filters: Filters) {
  const q=reportFilter(filters)
  if (filters.after) {
    q.values.push(filters.after)
    q.text+=` AND (e.created_at,e.id)<(SELECT created_at,id FROM course_waitlist_entries WHERE id=$${q.values.length})`
  }
  q.values.push(filters.limit+1)
  const {rows}=await pool.query(`SELECT e.*,c.title AS course_title,h.label AS cohort_label FROM course_waitlist_entries e JOIN courses c ON c.id=e.course_id LEFT JOIN course_cohorts h ON h.id=e.cohort_id WHERE ${q.text} ORDER BY e.created_at DESC,e.id DESC LIMIT $${q.values.length}`,q.values)
  return {rows:rows.slice(0,filters.limit),next:rows.length>filters.limit?rows[filters.limit-1].id:null}
}
export async function summary(pool: Pool, filters: Filters) {
  const q=reportFilter(filters)
  const {rows}=await pool.query(`SELECT e.status,count(*)::int AS count FROM course_waitlist_entries e WHERE ${q.text} GROUP BY e.status`,q.values)
  const counts=Object.fromEntries(['waiting','notified','converted','unsubscribed'].map(status=>[status,Number(rows.find(r=>r.status===status)?.count??0)]))
  return {...counts,interested:counts.waiting+counts.notified,total:Object.values(counts).reduce((a,b)=>a+b,0)}
}
export async function exportCsv(pool: Pool, filters: Filters, actor: number) {
  if (filters.after) throw new WaitlistError(422,'export_cursor_not_supported')
  const q=reportFilter(filters,true)
  return command(pool,async db=> {
    const {rows}=await db.query(`SELECT e.*,c.title AS course_title,h.label AS cohort_label FROM course_waitlist_entries e JOIN courses c ON c.id=e.course_id LEFT JOIN course_cohorts h ON h.id=e.cohort_id WHERE ${q.text} ORDER BY e.created_at,e.id LIMIT 10001`,q.values)
    if (rows.length>10000) throw new WaitlistError(422,'narrow_export_filters')
    const fields=['id','course_id','course_title','cohort_label','full_name','email_normalized','phone_normalized','status','created_at','requested_at','status_changed_at','first_source','utm_source','utm_medium','utm_campaign','utm_term','utm_content']
    const csv=encodeCsv(fields,rows.map(r=>fields.map(k=>r[k] instanceof Date?r[k].toISOString():r[k])))
    if (Buffer.byteLength(csv)>10*1024*1024) throw new WaitlistError(422,'narrow_export_filters')
    await audit(db,actor,filters.course??null,'export',{filters,rowCount:rows.length})
    return csv
  })
}
export async function settings(pool: Pool, courseId: number) {
  const results=await Promise.all([
    pool.query('SELECT mode,revision FROM course_registration_policies WHERE course_id=$1',[courseId]),
    pool.query('SELECT * FROM course_waitlist_configurations WHERE course_id=$1',[courseId]),
    pool.query('SELECT * FROM course_cohorts WHERE course_id=$1 ORDER BY id',[courseId]),
  ])
  return {policy:results[0].rows[0]??{mode:'closed',revision:0},configuration:results[1].rows[0]??null,cohorts:results[2].rows}
}
