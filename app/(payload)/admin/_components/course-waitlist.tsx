'use client'
import {WaitlistPriceStages, type DisplayPriceStage} from './waitlist-price-stages'
import {useAuth,useDocumentInfo,Pill} from '@payloadcms/ui'
import {useCallback,useEffect,useState} from 'react'
import './course-waitlist.css'
import {WaitlistConversionLink} from './waitlist-conversion'
import {waitlistCopy} from '../../../../waitlist/copy'

type Settings={policy:{mode:string;revision:number};configuration:null|{price_stages?:DisplayPriceStage[];form_hint?:string;submit_note?:string;headline:string;short_description:string;estimated_price_label:string|null;confirmation_message:string;cohort_label:string|null;wording_version:string;revision:number};cohorts:{id:number;label:string;mode:string|null;revision:number}[]}
type Entry={id:number;full_name:string;email_normalized:string|null;phone_normalized:string|null;status:string;revision:number;requested_at:string}
const labels:Record<string,string>={closed:'Closed',waitlist:'Waitlist',open:'Open',waiting:'Waiting',notified:'Notified',converted:'Enrolled',unsubscribed:'Unsubscribed',inherit:'Use course setting'}
const control={minHeight:44,maxWidth:'100%',font:'inherit'} as const
async function api(path:string,body?:unknown) {
  const response=await fetch('/admin/api/waitlist'+path,{credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:undefined,...(body?{method:'POST',body:JSON.stringify(body)}:{})})
  const result=await response.json()
  if(!response.ok)throw new Error(result.error||'temporarily_unavailable')
  return result
}
const date=(value:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'}).format(new Date(value))
export function CourseWaitlistField() {
  const {user}=useAuth(),{id}=useDocumentInfo()
  if(!id||user?.role!=='admin'||user.disabled)return null
  return <CourseWaitlist courseId={Number(id)}/>
}
function CourseWaitlist({courseId}:{courseId:number}) {
  const [settings,setSettings]=useState<Settings|null>(null),[rows,setRows]=useState<Entry[]>([]),[counts,setCounts]=useState<Record<string,number>>({}),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const [filter,setFilter]=useState(''),[cohortFilter,setCohortFilter]=useState(''),[next,setNext]=useState<number|null>(null)
  const [headline,setHeadline]=useState<string>(waitlistCopy.headline),[description,setDescription]=useState(''),[price,setPrice]=useState(''),[confirmation,setConfirmation]=useState<string>(waitlistCopy.confirmation),[cohortLabel,setCohortLabel]=useState(''),[wording,setWording]=useState('issue31-v1')
  const [priceStages,setPriceStages]=useState<DisplayPriceStage[]>([]),[formHint,setFormHint]=useState(''),[submitNote,setSubmitNote]=useState('')
  const [mode,setMode]=useState('closed'),[cohortKey,setCohortKey]=useState(''),[newCohortLabel,setNewCohortLabel]=useState(''),[deliveryType,setDeliveryType]=useState('recorded')
  const query='course='+courseId+(filter?'&status='+filter:'')+(cohortFilter?'&cohort='+cohortFilter:'')
  const refresh=useCallback(async()=>{
    const [s,e,c]=await Promise.all([api(`/courses/${courseId}/settings`),api('/entries?'+query),api('/summary?course='+courseId+(cohortFilter?'&cohort='+cohortFilter:''))])
    setSettings(s);setRows(e.rows);setNext(e.next);setCounts(c);setMode(s.policy.mode)
    const config=s.configuration
    if(config){setPriceStages(config.price_stages||[]);setFormHint(config.form_hint||'');setSubmitNote(config.submit_note||'');setHeadline(config.headline ?? '');setDescription(config.short_description);setPrice(config.estimated_price_label||'');setConfirmation(config.confirmation_message);setCohortLabel(config.cohort_label||'');setWording(config.wording_version)}
  },[courseId,query,cohortFilter])
  useEffect(()=>{let active=true;Promise.resolve().then(()=>{if(active)return refresh()}).catch(()=>{if(active)setError('Could not load data. Try again.')});return ()=>{active=false}},[refresh])
  async function run(work:()=>Promise<unknown>) {
    if(busy)return
    setBusy(true);setError('');setNotice('')
    try{await work();await refresh();setNotice('Changes saved. No messages were sent.')}catch{setError('Could not save changes. Refresh the page and try again.')}finally{setBusy(false)}
  }
  return <section className="course-waitlist" dir="ltr" aria-label="Course waitlist" data-waitlist-admin="true">
    <h3>Course waitlist</h3>
    <p><a className="btn btn--style-secondary" style={control} href={'/admin/api/waitlist/export?course='+courseId+'&status=all'}>Download waitlist CSV</a></p>
    <WaitlistConversionLink courseId={courseId}/>
    {!settings&&!error?<p role="status">Loading…</p>:null}
    <dl className="course-waitlist__metrics"><div><dt>Interested leads</dt><dd data-waitlist-interested>{counts.interested??'—'}</dd></div>{[['total','Total'],['converted','Enrolled'],['unsubscribed','Unsubscribed']].map(([key,label])=><div key={key}><dt>{label}</dt><dd>{counts[key]??'—'}</dd></div>)}</dl>
    <p>Counts show deduplicated leads, not necessarily different people. Test submissions are excluded. Times are shown in Israel time.</p>
    {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
    <details><summary style={control}>Waitlist settings</summary>
      <div style={{display:'grid',gap:12,maxWidth:560}}>
        <label>Headline <small>Leave empty to hide the heading.</small><input dir="auto" style={{...control,width:'100%'}} value={headline} maxLength={140} onChange={e=>setHeadline(e.target.value)}/></label>
        <label>Short description<textarea dir="auto" style={{...control,width:'100%'}} value={description} maxLength={500} onChange={e=>setDescription(e.target.value)}/></label>
        <label>Estimated price label<input dir="auto" style={{...control,width:'100%'}} value={price} maxLength={120} onChange={e=>setPrice(e.target.value)}/></label>
        <WaitlistPriceStages value={priceStages} onChange={setPriceStages} disabled={busy}/>
        <label>Form hint<input dir="auto" value={formHint} maxLength={200} onChange={e=>setFormHint(e.target.value)}/></label>
        <label>Submit note<textarea dir="auto" value={submitNote} maxLength={300} onChange={e=>setSubmitNote(e.target.value)}/></label>
        <label>Confirmation message<textarea dir="auto" style={{...control,width:'100%'}} value={confirmation} maxLength={300} onChange={e=>setConfirmation(e.target.value)}/></label>
        <label>Cohort label<input dir="auto" style={control} value={cohortLabel} maxLength={100} onChange={e=>setCohortLabel(e.target.value)}/></label>
        <label>Request wording version<input style={control} value={wording} maxLength={80} onChange={e=>setWording(e.target.value)}/></label>
        <button type="button" className="btn btn--style-secondary" disabled={busy} style={control} onClick={()=>run(()=>api(`/courses/${courseId}/configuration`,{priceStages,formHint:formHint||null,submitNote:submitNote||null,headline,shortDescription:description,estimatedPriceLabel:price||null,confirmationMessage:confirmation,cohortLabel:cohortLabel||null,wordingVersion:wording,expectedRevision:Number(settings?.configuration?.revision??0)}))}>Save settings</button>
      </div>
    </details>
    <div className="course-waitlist__controls"><label>Registration mode<select style={control} value={mode} onChange={e=>setMode(e.target.value)}>{['closed','waitlist','open'].map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>{' '}
    <button type="button" className="btn btn--style-secondary" disabled={busy||!settings} style={control} onClick={()=>{
      if(window.confirm(`Change registration mode to ${labels[mode]}? This changes form and payment availability. No messages will be sent and existing enrollments will stay unchanged.`))run(()=>api(`/courses/${courseId}/mode`,{mode,expectedRevision:Number(settings!.policy.revision)}))
    }}>Update registration mode</button></div>
    <details><summary style={control}>Cohorts</summary>
      {settings?.cohorts.map(c=><p key={c.id}>{c.label} ({labels[c.mode||'inherit']}): {['closed','waitlist','open'].map(m=><button type="button" style={control} disabled={busy} key={m} onClick={()=>{if(window.confirm(`Change ${c.label} to ${labels[m]}? No messages will be sent.`))run(()=>api(`/courses/${courseId}/mode`,{mode:m,cohortId:c.id,expectedRevision:Number(c.revision)}))}}>{labels[m]}</button>)}</p>)}
      <label>Delivery type<select style={control} value={deliveryType} onChange={e=>setDeliveryType(e.target.value)}><option value="recorded">Recorded</option><option value="live">Live</option></select></label>
      <label>Cohort key<input style={control} value={cohortKey} onChange={e=>setCohortKey(e.target.value)}/></label>
      <label>Cohort label <input dir="auto" style={control} value={newCohortLabel} onChange={e=>setNewCohortLabel(e.target.value)}/></label>
      <button type="button" style={control} disabled={busy} onClick={()=>run(()=>api(`/courses/${courseId}/cohorts`,{key:cohortKey,label:newCohortLabel,deliveryType}))}>Add cohort</button>
    </details>
    <p><a href={`/admin/collections/course-waitlist-entries?where[course][equals]=${courseId}`}>View all waitlist entries</a></p>
    <div className="course-waitlist__filters"><label>Filter by status<select style={control} value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All statuses</option>{['waiting','notified','converted','unsubscribed'].map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>{' '}
    <label>Filter by cohort<select style={control} value={cohortFilter} onChange={e=>setCohortFilter(e.target.value)}><option value="">All cohorts</option>{settings?.cohorts.map(c=><option key={c.id} value={c.id} dir="auto" data-admin-content="authored">{c.label}</option>)}</select></label></div>
    <p className="course-waitlist__exports"><a href={'/admin/api/waitlist/export?'+query}>Export CSV {filter?'('+labels[filter]+')':'(Waiting and Notified)'}</a> · <a href={'/admin/api/waitlist/export?course='+courseId+'&status=all'+(cohortFilter?'&cohort='+cohortFilter:'')}>Export all statuses</a></p>
    <div className="course-waitlist__table-scroll">
      <table className="course-waitlist__table"><colgroup>{['name','contact','status','date','action'].map(column=><col key={column} className={'course-waitlist__column--'+column}/>)}</colgroup><thead><tr>{['Name','Contact details','Status','Requested at (Israel time)','Verified action'].map(t=><th key={t} scope="col">{t}</th>)}</tr></thead><tbody>
        {settings&&!rows.length?<tr><td colSpan={5}>No records to display.</td></tr>:null}
        {rows.map(e=><tr key={e.id}><td><a href={'/admin/collections/course-waitlist-entries/'+e.id}><bdi data-admin-content="authored">{e.full_name}</bdi></a></td><td dir="ltr">{e.email_normalized}<br/>{e.phone_normalized}</td><td><Pill>{labels[e.status]}</Pill></td><td>{date(e.requested_at)}</td><td><StatusCommand entry={e} busy={busy} run={run}/></td></tr>)}
      </tbody></table>
    </div>
    {next?<button type="button" style={control} disabled={busy} onClick={async()=>{try{const r=await api('/entries?'+query+'&after='+next);setRows(old=>[...old,...r.rows]);setNext(r.next)}catch{setError('Could not load more entries. Try again.')}}}>Load more entries</button>:null}
  </section>
}
function StatusCommand({entry,busy,run}:{entry:Entry;busy:boolean;run:(work:()=>Promise<unknown>)=>void}) {
  const [status,setStatus]=useState(entry.status),[enrollment,setEnrollment]=useState(''),[verified,setVerified]=useState(false)
  const reasons:Record<string,string>={notified:'approved_notification',converted:'verified_enrollment',unsubscribed:'verified_unsubscribe',waiting:'verified_renewal'}
  const allowed:Record<string,string[]>={waiting:['notified','converted','unsubscribed'],notified:['converted','unsubscribed'],converted:['unsubscribed'],unsubscribed:['waiting']}
  return <div className="course-waitlist__action">
    <label>New status<select style={control} value={status} onChange={e=>setStatus(e.target.value)}><option value={entry.status}>{labels[entry.status]}</option>{allowed[entry.status].map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>
    {status==='converted'?<label>Verified enrollment ID for this course<input style={control} type="number" min="1" value={enrollment} onChange={e=>setEnrollment(e.target.value)}/></label>:null}
    <label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/><span>I verified the request, enrollment or approved external notification.</span></label>
    <button type="button" disabled={busy||!verified||status===entry.status} style={control} onClick={()=>run(()=>api(`/entries/${entry.id}/status`,{status,reason:reasons[status],expectedRevision:Number(entry.revision),...(status==='converted'?{enrollmentId:Number(enrollment)}:{})}))}>Save verified status</button>
  </div>
}

export function WaitlistStatusCell({cellData}:{cellData?:unknown}) {return <Pill>{typeof cellData==='string'?(labels[cellData]||cellData):''}</Pill>}
