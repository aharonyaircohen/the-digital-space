'use client'
import {useAuth,useDocumentInfo,Pill} from '@payloadcms/ui'
import {useCallback,useEffect,useState} from 'react'
import './course-waitlist.css'
import {waitlistCopy} from '../../../../waitlist/copy'

type Settings={policy:{mode:string;revision:number};configuration:null|{headline:string;short_description:string;estimated_price_label:string|null;confirmation_message:string;cohort_label:string|null;wording_version:string;revision:number};cohorts:{id:number;label:string;mode:string|null;revision:number}[]}
type Entry={id:number;full_name:string;email_normalized:string|null;phone_normalized:string|null;status:string;revision:number;requested_at:string}
const labels:Record<string,string>={closed:'סגור',waitlist:'רשימת המתנה',open:'פתוח',waiting:'ממתינים',notified:'עודכנו',converted:'נרשמו לקורס',unsubscribed:'הוסרו',inherit:'לפי הגדרת הקורס'}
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
  useEffect(()=>{let active=true;Promise.resolve().then(()=>{if(active)return refresh()}).catch(()=>{if(active)setError('לא ניתן לטעון את הנתונים. נסו שוב.')});return ()=>{active=false}},[refresh])
  async function run(work:()=>Promise<unknown>) {
    if(busy)return
    setBusy(true);setError('');setNotice('')
    try{await work();await refresh();setNotice('השינויים נשמרו. לא נשלחו הודעות.')}catch{setError('לא ניתן לשמור את השינוי. רעננו ונסו שוב.')}finally{setBusy(false)}
  }
  return <section className="course-waitlist" dir="rtl" aria-label="רשימת המתנה לקורס" data-waitlist-admin="true">
    <h3>רשימת המתנה לקורס</h3>
    <dl className="course-waitlist__metrics"><div><dt>מתעניינים</dt><dd data-waitlist-interested>{counts.interested??'—'}</dd></div>{[['total','סך הכול'],['converted','נרשמו לקורס'],['unsubscribed','הוסרו']].map(([key,label])=><div key={key}><dt>{label}</dt><dd>{counts[key]??'—'}</dd></div>)}</dl>
    <p>הספירה מציגה פניות ללא כפילויות, ולא בהכרח אנשים שונים. פניות בדיקה אינן נספרות. השעות מוצגות לפי שעון ישראל.</p>
    {error?<p role="alert">{error}</p>:null}{notice?<p role="status">{notice}</p>:null}
    <details><summary style={control}>הגדרות רשימת ההמתנה</summary>
      <div style={{display:'grid',gap:12,maxWidth:560}}>
        <label>כותרת<input style={{...control,width:'100%'}} value={headline} maxLength={140} onChange={e=>setHeadline(e.target.value)}/></label>
        <label>תיאור קצר<textarea style={{...control,width:'100%'}} value={description} maxLength={500} onChange={e=>setDescription(e.target.value)}/></label>
        <label>תווית מחיר משוער<input style={{...control,width:'100%'}} value={price} maxLength={120} onChange={e=>setPrice(e.target.value)}/></label>
        <label>הודעת אישור<textarea style={{...control,width:'100%'}} value={confirmation} maxLength={300} onChange={e=>setConfirmation(e.target.value)}/></label>
        <label>תווית מחזור<input style={control} value={cohortLabel} maxLength={100} onChange={e=>setCohortLabel(e.target.value)}/></label>
        <label>גרסת נוסח הבקשה<input style={control} value={wording} maxLength={80} onChange={e=>setWording(e.target.value)}/></label>
        <button type="button" className="btn btn--style-secondary" disabled={busy} style={control} onClick={()=>run(()=>api(`/courses/${courseId}/configuration`,{headline,shortDescription:description,estimatedPriceLabel:price||null,confirmationMessage:confirmation,cohortLabel:cohortLabel||null,wordingVersion:wording,expectedRevision:Number(settings?.configuration?.revision??0)}))}>שמירת הגדרות</button>
      </div>
    </details>
    <div className="course-waitlist__controls"><label>מצב הרשמה<select style={control} value={mode} onChange={e=>setMode(e.target.value)}>{['closed','waitlist','open'].map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>{' '}
    <button type="button" className="btn btn--style-secondary" disabled={busy||!settings} style={control} onClick={()=>{
      if(window.confirm(`לעדכן את מצב ההרשמה ל״${labels[mode]}״? השינוי משפיע על זמינות הטופס והתשלום. לא יישלחו הודעות ולא ישתנו הרשמות קיימות.`))run(()=>api(`/courses/${courseId}/mode`,{mode,expectedRevision:Number(settings!.policy.revision)}))
    }}>עדכון מצב ההרשמה</button></div>
    <details><summary style={control}>מחזורים</summary>
      {settings?.cohorts.map(c=><p key={c.id}>{c.label} ({labels[c.mode||'inherit']}): {['closed','waitlist','open'].map(m=><button type="button" style={control} disabled={busy} key={m} onClick={()=>{if(window.confirm(`לעדכן את ${c.label} ל״${labels[m]}״? לא יישלחו הודעות.`))run(()=>api(`/courses/${courseId}/mode`,{mode:m,cohortId:c.id,expectedRevision:Number(c.revision)}))}}>{labels[m]}</button>)}</p>)}
      <label>מזהה קבוע למחזור<input style={control} value={cohortKey} onChange={e=>setCohortKey(e.target.value)}/></label>
      <label>תווית מחזור <input style={control} value={newCohortLabel} onChange={e=>setNewCohortLabel(e.target.value)}/></label>
      <button type="button" style={control} disabled={busy} onClick={()=>run(()=>api(`/courses/${courseId}/cohorts`,{key:cohortKey,label:newCohortLabel}))}>הוספת מחזור</button>
    </details>
    <p><a href={`/admin/collections/course-waitlist-entries?where[course][equals]=${courseId}`}>לרשימת הפניות המלאה</a></p>
    <div className="course-waitlist__filters"><label>סינון לפי סטטוס<select style={control} value={filter} onChange={e=>setFilter(e.target.value)}><option value="">כל הסטטוסים</option>{['waiting','notified','converted','unsubscribed'].map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>{' '}
    <label>סינון לפי מחזור<select style={control} value={cohortFilter} onChange={e=>setCohortFilter(e.target.value)}><option value="">כל המחזורים</option>{settings?.cohorts.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label></div>
    <p className="course-waitlist__exports"><a href={'/admin/api/waitlist/export?'+query}>ייצוא CSV {filter?'('+labels[filter]+')':'(ממתינים ועודכנו)'}</a> · <a href={'/admin/api/waitlist/export?course='+courseId+'&status=all'+(cohortFilter?'&cohort='+cohortFilter:'')}>ייצוא כל הסטטוסים</a></p>
    <div className="course-waitlist__table-scroll">
      <table className="course-waitlist__table"><colgroup>{['name','contact','status','date','action'].map(column=><col key={column} className={'course-waitlist__column--'+column}/>)}</colgroup><thead><tr>{['שם','פרטי קשר','סטטוס','מועד הפנייה (שעון ישראל)','פעולה מאומתת'].map(t=><th key={t} scope="col">{t}</th>)}</tr></thead><tbody>
        {rows.map(e=><tr key={e.id}><td><a href={'/admin/collections/course-waitlist-entries/'+e.id}>{e.full_name}</a></td><td dir="ltr">{e.email_normalized}<br/>{e.phone_normalized}</td><td><Pill>{labels[e.status]}</Pill></td><td>{date(e.requested_at)}</td><td><StatusCommand entry={e} busy={busy} run={run}/></td></tr>)}
      </tbody></table>
    </div>
    {next?<button type="button" style={control} disabled={busy} onClick={async()=>{try{const r=await api('/entries?'+query+'&after='+next);setRows(old=>[...old,...r.rows]);setNext(r.next)}catch{setError('לא ניתן לשמור את השינוי. רעננו ונסו שוב.')}}}>טעינת פניות נוספות</button>:null}
  </section>
}
function StatusCommand({entry,busy,run}:{entry:Entry;busy:boolean;run:(work:()=>Promise<unknown>)=>void}) {
  const [status,setStatus]=useState(entry.status),[enrollment,setEnrollment]=useState(''),[verified,setVerified]=useState(false)
  const reasons:Record<string,string>={notified:'approved_notification',converted:'verified_enrollment',unsubscribed:'verified_unsubscribe',waiting:'verified_renewal'}
  const allowed:Record<string,string[]>={waiting:['notified','converted','unsubscribed'],notified:['converted','unsubscribed'],converted:['unsubscribed'],unsubscribed:['waiting']}
  return <div className="course-waitlist__action">
    <label>סטטוס חדש<select style={control} value={status} onChange={e=>setStatus(e.target.value)}><option value={entry.status}>{labels[entry.status]}</option>{allowed[entry.status].map(v=><option key={v} value={v}>{labels[v]}</option>)}</select></label>
    {status==='converted'?<label>מזהה הרשמה מאומתת לאותו קורס<input style={control} type="number" min="1" value={enrollment} onChange={e=>setEnrollment(e.target.value)}/></label>:null}
    <label><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/><span>אימתתי את הבקשה, ההרשמה או ההודעה החיצונית שאושרה.</span></label>
    <button type="button" disabled={busy||!verified||status===entry.status} style={control} onClick={()=>run(()=>api(`/entries/${entry.id}/status`,{status,reason:reasons[status],expectedRevision:Number(entry.revision),...(status==='converted'?{enrollmentId:Number(enrollment)}:{})}))}>שמירת סטטוס מאומת</button>
  </div>
}

export function WaitlistStatusCell({cellData}:{cellData?:unknown}) {return <Pill>{typeof cellData==='string'?(labels[cellData]||cellData):''}</Pill>}
