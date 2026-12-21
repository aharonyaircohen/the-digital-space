'use client'
import {useAuth,useDocumentInfo,Pill} from '@payloadcms/ui'
import {useCallback,useEffect,useState} from 'react'
import {waitlistCopy} from '../../../../waitlist/copy'

type Settings={policy:{mode:string;revision:number};configuration:null|{headline:string;short_description:string;estimated_price_label:string|null;confirmation_message:string;cohort_label:string|null;wording_version:string;revision:number};cohorts:{id:number;label:string;mode:string|null;revision:number}[]}
type Entry={id:number;full_name:string;email_normalized:string|null;phone_normalized:string|null;status:string;revision:number;requested_at:string}
const frame={marginBlock:'1rem',padding:'1rem',minInlineSize:0,maxInlineSize:'100%'} as const
const control={minHeight:44,maxWidth:'100%',font:'inherit'} as const
async function api(path:string,body?:unknown) {
  const response=await fetch('/admin/api/waitlist'+path,{credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:undefined,...(body?{method:'POST',body:JSON.stringify(body)}:{})})
  const result=await response.json()
  if(!response.ok)throw new Error(result.error||'temporarily_unavailable')
  return result
}
const date=(value:string)=>new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'short',timeStyle:'short'}).format(new Date(value))
export function CourseWaitlistField() {
  const {user}=useAuth(),{id}=useDocumentInfo()
  if(!id||user?.role!=='admin'||user.disabled)return null
  return <CourseWaitlist courseId={Number(id)}/>
}
function CourseWaitlist({courseId}:{courseId:number}) {
  const [settings,setSettings]=useState<Settings|null>(null),[rows,setRows]=useState<Entry[]>([]),[counts,setCounts]=useState<Record<string,number>>({}),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const [filter,setFilter]=useState(''),[cohortFilter,setCohortFilter]=useState(''),[next,setNext]=useState<number|null>(null)
  const [headline,setHeadline]=useState<string>(waitlistCopy.headline),[description,setDescription]=useState(''),[price,setPrice]=useState(''),[confirmation,setConfirmation]=useState<string>(waitlistCopy.confirmation),[cohortLabel,setCohortLabel]=useState(''),[wording,setWording]=useState('issue31-v1')
  const [mode,setMode]=useState('closed'),[cohortKey,setCohortKey]=useState(''),[newCohortLabel,setNewCohortLabel]=useState('')
  const query='course='+courseId+(filter?'&status='+filter:'')+(cohortFilter?'&cohort='+cohortFilter:'')
  const refresh=useCallback(async()=>{
    const [s,e,c]=await Promise.all([api(`/courses/${courseId}/settings`),api('/entries?'+query),api('/summary?course='+courseId+(cohortFilter?'&cohort='+cohortFilter:''))])
    setSettings(s);setRows(e.rows);setNext(e.next);setCounts(c);setMode(s.policy.mode)
    const config=s.configuration
    if(config){setHeadline(config.headline);setDescription(config.short_description);setPrice(config.estimated_price_label||'');setConfirmation(config.confirmation_message);setCohortLabel(config.cohort_label||'');setWording(config.wording_version)}
  },[courseId,query,cohortFilter])
  useEffect(()=>{let active=true;Promise.resolve().then(()=>{if(active)return refresh()}).catch(e=>{if(active)setError(e.message)});return ()=>{active=false}},[refresh])
  async function run(work:()=>Promise<unknown>) {
    if(busy)return
    setBusy(true);setError('');setNotice('')
    try{await work();await refresh();setNotice('Saved. No notifications were sent.')}catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <fieldset style={frame} data-waitlist-admin="true">
    <legend>Course waitlist</legend>
    <p>Interested: <strong data-waitlist-interested>{counts.interested??'—'}</strong> · Total: {counts.total??'—'} · Converted: {counts.converted??'—'} · Unsubscribed: {counts.unsubscribed??'—'}</p>
    <p>Counts represent deduplicated lead records, not unique humans. Test identities are excluded. Time zone: Asia/Jerusalem.</p>
    {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
    <details><summary style={control}>Waitlist configuration</summary>
      <div style={{display:'grid',gap:12,maxWidth:560}}>
        <label>Headline<input style={{...control,width:'100%'}} value={headline} maxLength={140} onChange={e=>setHeadline(e.target.value)}/></label>
        <label>Short description<textarea style={{...control,width:'100%'}} value={description} maxLength={500} onChange={e=>setDescription(e.target.value)}/></label>
        <label>Estimated price label<input style={{...control,width:'100%'}} value={price} maxLength={120} onChange={e=>setPrice(e.target.value)}/></label>
        <label>Confirmation<textarea style={{...control,width:'100%'}} value={confirmation} maxLength={300} onChange={e=>setConfirmation(e.target.value)}/></label>
        <label>Cohort label<input style={control} value={cohortLabel} maxLength={100} onChange={e=>setCohortLabel(e.target.value)}/></label>
        <label>Request wording version<input style={control} value={wording} maxLength={80} onChange={e=>setWording(e.target.value)}/></label>
        <button type="button" className="btn btn--style-secondary" disabled={busy} style={control} onClick={()=>run(()=>api(`/courses/${courseId}/configuration`,{headline,shortDescription:description,estimatedPriceLabel:price||null,confirmationMessage:confirmation,cohortLabel:cohortLabel||null,wordingVersion:wording,expectedRevision:Number(settings?.configuration?.revision??0)}))}>Save waitlist configuration</button>
      </div>
    </details>
    <label>Registration mode <select style={control} value={mode} onChange={e=>setMode(e.target.value)}>{['closed','waitlist','open'].map(v=><option key={v}>{v}</option>)}</select></label>{' '}
    <button type="button" className="btn btn--style-secondary" disabled={busy||!settings} style={control} onClick={()=>{
      if(window.confirm(`Change registration to ${mode}? This changes submission and checkout availability. It does not notify leads or alter enrollments.`))run(()=>api(`/courses/${courseId}/mode`,{mode,expectedRevision:Number(settings!.policy.revision)}))
    }}>Apply registration mode</button>
    <details><summary style={control}>Cohorts</summary>
      {settings?.cohorts.map(c=><p key={c.id}>{c.label} ({c.mode||'inherit'}): {['closed','waitlist','open'].map(m=><button type="button" style={control} disabled={busy} key={m} onClick={()=>{if(window.confirm(`Set ${c.label} to ${m}? No notifications will be sent.`))run(()=>api(`/courses/${courseId}/mode`,{mode:m,cohortId:c.id,expectedRevision:Number(c.revision)}))}}>{m}</button>)}</p>)}
      <label>Stable cohort key <input style={control} value={cohortKey} onChange={e=>setCohortKey(e.target.value)}/></label>
      <label>Cohort label <input style={control} value={newCohortLabel} onChange={e=>setNewCohortLabel(e.target.value)}/></label>
      <button type="button" style={control} disabled={busy} onClick={()=>run(()=>api(`/courses/${courseId}/cohorts`,{key:cohortKey,label:newCohortLabel}))}>Add cohort</button>
    </details>
    <p><a href={`/admin/collections/course-waitlist-entries?where[course][equals]=${courseId}`}>Native waitlist list</a></p>
    <label>Status filter <select style={control} value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All statuses</option>{['waiting','notified','converted','unsubscribed'].map(v=><option key={v}>{v}</option>)}</select></label>{' '}
    <label>Cohort filter <select style={control} value={cohortFilter} onChange={e=>setCohortFilter(e.target.value)}><option value="">All cohorts</option>{settings?.cohorts.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
    <p><a href={'/admin/api/waitlist/export?'+query}>Export CSV {filter?'('+filter+')':'(waiting + notified)'}</a> · <a href={'/admin/api/waitlist/export?course='+courseId+'&status=all'+(cohortFilter?'&cohort='+cohortFilter:'')}>Export all statuses</a></p>
    <div style={{overflowX:'auto',maxWidth:'100%'}}>
      <table style={{width:'100%',textAlign:'start',borderSpacing:12}}><thead><tr>{['Name','Contact','Status','Requested (Asia/Jerusalem)','Verified action'].map(t=><th key={t} scope="col">{t}</th>)}</tr></thead><tbody>
        {rows.map(e=><tr key={e.id}><td><a href={'/admin/collections/course-waitlist-entries/'+e.id}>{e.full_name}</a></td><td dir="ltr">{e.email_normalized}<br/>{e.phone_normalized}</td><td><Pill>{e.status}</Pill></td><td>{date(e.requested_at)}</td><td><StatusCommand entry={e} busy={busy} run={run}/></td></tr>)}
      </tbody></table>
    </div>
    {next?<button type="button" style={control} disabled={busy} onClick={async()=>{try{const r=await api('/entries?'+query+'&after='+next);setRows(old=>[...old,...r.rows]);setNext(r.next)}catch(e){setError((e as Error).message)}}}>More entries</button>:null}
  </fieldset>
}
function StatusCommand({entry,busy,run}:{entry:Entry;busy:boolean;run:(work:()=>Promise<unknown>)=>void}) {
  const [status,setStatus]=useState(entry.status),[enrollment,setEnrollment]=useState(''),[verified,setVerified]=useState(false)
  const reasons:Record<string,string>={notified:'approved_notification',converted:'verified_enrollment',unsubscribed:'verified_unsubscribe',waiting:'verified_renewal'}
  const allowed:Record<string,string[]>={waiting:['notified','converted','unsubscribed'],notified:['converted','unsubscribed'],converted:['unsubscribed'],unsubscribed:['waiting']}
  return <div style={{display:'grid',gap:8,minWidth:190}}>
    <label>New status <select style={control} value={status} onChange={e=>setStatus(e.target.value)}><option value={entry.status}>{entry.status}</option>{allowed[entry.status].map(v=><option key={v}>{v}</option>)}</select></label>
    {status==='converted'?<label>Verified same-course enrollment ID<input style={control} type="number" min="1" value={enrollment} onChange={e=>setEnrollment(e.target.value)}/></label>:null}
    <label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> I verified this request, enrollment, or approved external notification.</label>
    <button type="button" disabled={busy||!verified||status===entry.status} style={control} onClick={()=>run(()=>api(`/entries/${entry.id}/status`,{status,reason:reasons[status],expectedRevision:Number(entry.revision),...(status==='converted'?{enrollmentId:Number(enrollment)}:{})}))}>Record verified status</button>
  </div>
}

export function WaitlistStatusCell({cellData}:{cellData?:unknown}) {return <Pill>{typeof cellData==='string'?cellData:''}</Pill>}
