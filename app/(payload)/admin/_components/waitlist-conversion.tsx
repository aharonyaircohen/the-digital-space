'use client'
import './waitlist-conversion.css'
import {useAuth} from '@payloadcms/ui'
import {useCallback,useEffect,useState,useRef} from 'react'
type Offering={id:number;state:string;revision:number;priority:boolean;cohort_id:number|null;capacity:number|null;recommended_minimum:number|null;starts_at:string|null;expires_at:string|null}
type Batch={id:number;kind:string;status:string;digest:string;results?:Record<string,number>}
type Workspace={offering:Offering|null;csrf:string;now:string;cohorts:{id:number;label:string;delivery_type:string}[];counts:{status:string;count:number}[];batches:Batch[];manualAcknowledgment:string}
type Preview={digest:string;snapshot:{kind:'opening'|'reminder';deadline:string;recipients:unknown[];count?:number;audienceDigest?:string;next:number|null};sample:{subject:string;html:string;text:string};fallback:{subject:string;html:string;text:string}}
async function api(courseId:number,path='',body?:unknown) {
 const r=await fetch(`/admin/api/waitlist-conversion/courses/${courseId}${path}`,{credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:undefined,...(body?{method:'POST',body:JSON.stringify(body)}:{})})
 const value=await r.json();if(!r.ok)throw new Error(value.error||'Request failed');return value
}
export function WaitlistConversionLink({courseId}:{courseId:number}) {return <p><a href={`/admin/waitlist-conversion?course=${courseId}`}>Open registration workspace</a></p>}
export function WaitlistConversionView() {
 const {user}=useAuth()
 const [courseId,setCourseId]=useState(0)
 useEffect(()=>{Promise.resolve().then(()=>setCourseId(Number(new URL(window.location.href).searchParams.get('course'))||0))},[])
 if(user?.role!=='admin'||user.disabled)return <p dir="ltr">Admin access required.</p>
 return <main dir="ltr" className="conversion-main"><h1>Open registration</h1>{courseId?<Wizard courseId={courseId}/>:<p>Open this workspace from a course waitlist.</p>}</main>
}
export function Wizard({courseId}:{courseId:number}) {
 const [data,setData]=useState<Workspace|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[step,setStep]=useState(1)
 const [cohortId,setCohort]=useState(''),[priority,setPriority]=useState(true),[capacity,setCapacity]=useState(''),[minimum,setMinimum]=useState(''),[ack,setAck]=useState(false),[commit,setCommit]=useState(false),[preview,setPreview]=useState<Preview|null>(null),[prepared,setPrepared]=useState<Batch|null>(null)
 const [results,setResults]=useState<{batch:number;recipients:{id:number;email:string;status:string;reason:string|null;attempts:number}[];next:number|null}|null>(null)
 const initialized=useRef(false)
 const [recipientId,setRecipientId]=useState(''),[evidence,setEvidence]=useState(''),[nonDelivery,setNonDelivery]=useState(false),[reauthorize,setReauthorize]=useState(false)
 const refresh=useCallback(async()=>{
  const d:Workspace=await api(courseId);setData(d)
  if(d.offering&&!initialized.current){initialized.current=true;setStep(4);setCohort(String(d.offering.cohort_id||''));setPriority(d.offering.priority);setCapacity(String(d.offering.capacity||''));setMinimum(String(d.offering.recommended_minimum||''))}
 },[courseId])
 useEffect(()=>{Promise.resolve().then(refresh).catch(e=>setError(e.message))},[refresh])
 async function run(work:()=>Promise<unknown>) {
  if(busy)return;setBusy(true);setError('');setNotice('')
  try {await work();await refresh();setNotice('Action recorded. Review the current state below.')}catch(e){setError((e as Error).message);document.getElementById('conversion-error')?.focus()}finally{setBusy(false)}
 }
 const post=(path:string,body:Record<string,unknown>)=>api(courseId,path,{...body,csrf:data?.csrf})
 const command=(action:string,extra:Record<string,unknown>={})=>post('/command',{action,commandId:crypto.randomUUID(),expectedRevision:Number(data?.offering?.revision||0),...extra})
 const o=data?.offering,expired=!!o?.expires_at&&Date.parse(data?.now||'')>=Date.parse(o.expires_at)
 const live=data?.cohorts.find(c=>String(c.id)===cohortId)?.delivery_type==='live'
 const interested=data?.counts.filter(c=>['waiting','notified'].includes(c.status)).reduce((n,c)=>n+c.count,0)||0
 async function loadPreview(kind:'opening'|'reminder') {const p=await api(courseId,'/preview?kind='+kind);setPreview(p);setPrepared(null);setAck(false);setCommit(false);setStep(3)}
 return <section dir="ltr" data-conversion-workspace aria-label="Registration workspace" aria-busy={busy}>
  {error?<div id="conversion-error" tabIndex={-1} role="alert"><strong>{error==='conversion_disabled'?'Waitlist conversion is currently disabled on this environment.':error}</strong><p>Refresh to review current state.</p>{error==='conversion_disabled'?<details><summary>Technical details</summary><code>{error}</code></details>:null}</div>:null}
  {notice?<p role="status">{notice}</p>:null}
  {busy||(!data&&!error)?<p role="status" className="conversion-busy"><span aria-hidden="true">◌</span>{busy?'Working… Please wait.':'Loading workspace…'}</p>:null}
  <header className="conversion-overview">
   <div className="conversion-heading"><h2>Registration overview</h2><span className="conversion-state">State: {o?.state||'Not configured'}.</span></div>
   <p className="conversion-muted">Step {step} of 4. Review readiness, set access, preview the exact batch, then approve separately.</p>
   <ol className="conversion-steps" aria-label="Registration progress">{['Delivery and readiness','Registration plan','Exact batch preview','Confirm and approve'].map((label,index)=><li key={label} aria-current={step===index+1?'step':undefined} data-step-state={step===index+1?'current':step>index+1?'completed':'upcoming'}><span className="conversion-step-number" aria-hidden="true">{step>index+1?'✓':index+1}</span><span>{label}<small>{step===index+1?'Current':step>index+1?'Completed':'Upcoming'}</small></span></li>)}</ol>
   <dl className="conversion-metrics"><div><dt>Interested records</dt><dd>{interested}</dd></div><div><dt>Recommended minimum</dt><dd>{o?.recommended_minimum??'Not set'}</dd><small>Advisory only</small></div><div><dt>Deadline</dt><dd>{o?.expires_at?<><time dateTime={o.expires_at}>{new Date(o.expires_at).toLocaleString('en-GB',{timeZone:'Asia/Jerusalem'})}</time><small>Asia/Jerusalem / {o.expires_at} UTC.</small></>:'Not set'}</dd></div></dl>
   <p className="conversion-muted">Transport requires separate safety flags and exact batch approval. Preview makes no network delivery calls.</p>
  </header>
  {expired&&o?.state==='priority_open'?<aside role="status" className="conversion-expired"><strong>Priority window ended — public registration requires confirmation.</strong><p>The promised public opening is overdue until explicitly completed.</p><div className="conversion-actions"><button className="conversion-primary" disabled={busy} onClick={()=>run(()=>command('public'))}>Open public registration</button></div></aside>:null}
  {step===1?<section className="conversion-card" aria-labelledby="conversion-step-1"><h2 id="conversion-step-1">1. Delivery and readiness</h2><label>Existing delivery<select value={cohortId} onChange={e=>setCohort(e.target.value)}><option value="">Recorded (no cohort)</option>{data?.cohorts.map(c=><option key={c.id} value={c.id} data-admin-content="authored">{c.label}</option>)}</select></label>
   <p>Price, payment connection, published landing page, consent and screening must pass readiness before confirmation.</p>
   {live?<label>Optional capacity (capped rollout blocked until Phase 2)<input type="number" min="1" value={capacity} onChange={e=>setCapacity(e.target.value)}/></label>:<p>Recorded delivery is unlimited.</p>}
   <label>Recommended minimum (advisory)<input type="number" min="1" value={minimum} onChange={e=>setMinimum(e.target.value)}/></label><div className="conversion-actions"><button className="conversion-primary" onClick={()=>setStep(2)}>Next</button></div></section>:null}
  {step===2?<section className="conversion-card" aria-labelledby="conversion-step-2"><h2 id="conversion-step-2">2. Registration plan</h2><label>Access<select value={String(priority)} onChange={e=>setPriority(e.target.value==='true')}><option value="true">Priority registration (48 hours)</option><option value="false">Public registration</option></select></label><p>The 48 hour clock starts only at confirmed opening batch launch. Public registration always requires a manual command after expiry.</p><p>Recipient scope may include earlier cohort preferences. Original preferences are preserved.</p><div className="conversion-actions"><button className="conversion-primary" disabled={busy} onClick={()=>run(async()=>{await command('save',{cohortId:cohortId?Number(cohortId):null,priority,capacity:live&&capacity?Number(capacity):null,recommendedMinimum:minimum?Number(minimum):null});setStep(4)})}>Save draft</button></div></section>:null}
  {step===3&&preview?<section className="conversion-card" aria-labelledby="conversion-step-3"><h2 id="conversion-step-3">3. Exact batch preview</h2><p>{preview.snapshot.count??preview.snapshot.recipients.length} selected recipients. Complete audience digest: {preview.snapshot.audienceDigest??preview.digest}. Deadline: {preview.snapshot.deadline} Asia/Jerusalem. Digest: {preview.digest}</p><p>All eligible recipients are frozen using database passes of at most 200 records.</p>
   <p>Subject: <bdi data-admin-content="authored">{preview.sample.subject}</bdi></p><iframe title="Approved email preview" sandbox="" srcDoc={preview.sample.html} className="conversion-preview"/>
   <details><summary>Empty name fallback preview</summary><iframe title="Approved fallback preview" sandbox="" srcDoc={preview.fallback.html} className="conversion-preview conversion-preview-fallback"/></details>
   <div className="conversion-actions"><button className="conversion-primary" disabled={busy} onClick={()=>run(async()=>{const p=await post('/prepare',{commandId:crypto.randomUUID(),kind:preview.snapshot.kind,digest:preview.digest,after:0});setPrepared({...p,kind:preview.snapshot.kind,status:'prepared'});setStep(4)})}>Prepare exact snapshot</button></div></section>:null}
  {step===4?<section className="conversion-card" aria-labelledby="conversion-step-4"><h2 id="conversion-step-4">4. Confirm and approve separately</h2><p>Confirm opening records lifecycle approval. Priority remains prepared until its opening batch is explicitly launched.</p>
   <div className="conversion-actions"><button className="conversion-primary" disabled={busy||o?.state!=='draft'} onClick={()=>run(()=>command('confirm'))}>Confirm opening</button>
   <button disabled={busy||o?.state!=='ready'} onClick={()=>run(()=>loadPreview('opening'))}>Preview opening batch</button>
   <button disabled={busy||o?.state!=='priority_open'||expired} onClick={()=>run(()=>loadPreview('reminder'))}>Prepare reminder</button></div>
   {prepared?<section className="conversion-approval" aria-label="Exact batch approval">{preview?<><p>Exact snapshot: {preview.digest}. Deadline: {preview.snapshot.deadline} Asia/Jerusalem.</p><iframe title="Exact approved snapshot preview" sandbox="" srcDoc={preview.sample.html} className="conversion-preview"/></>:null}<label><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/>{data?.manualAcknowledgment}</label><label><input type="checkbox" checked={commit} onChange={e=>setCommit(e.target.checked)}/>I will perform the manual public opening at expiry to honor the approved copy.</label><div className="conversion-actions"><button className="conversion-primary" disabled={busy||!ack||!commit} onClick={()=>run(async()=>{await post('/approve',{commandId:crypto.randomUUID(),batchId:prepared.id,digest:prepared.digest,expectedRevision:Number(o?.revision||0),acknowledgment:data?.manualAcknowledgment,commitAtExpiry:commit});setAck(false);setCommit(false);setPrepared(null)})}>Approve and launch exact batch</button></div></section>:null}
   <p>Unknown or abandoned sending outcomes require human provider reconciliation. They are never automatically resent.</p>
   <div className="conversion-batches">{data?.batches.map(b=><article className="conversion-batch" key={b.id}><p>Batch {b.id}: {b.kind} / {b.status}. Results: {JSON.stringify(b.results??{})}</p><div className="conversion-actions"><button disabled={busy} onClick={()=>run(async()=>setResults({batch:b.id,...await api(courseId,'/recipients?batch='+b.id)}))}>Review recipient results</button>{b.status==='prepared'?<button onClick={()=>run(async()=>{setPreview(await api(courseId,'/batch?batch='+b.id));setPrepared(b);setAck(false);setCommit(false)})}>Review approval for batch {b.id}</button>:null}{b.status==='approved'?<button disabled={busy} onClick={()=>run(()=>post('/dispatch',{batchId:b.id}))}>Continue approved dispatch</button>:null}</div></article>)}</div>
   {results?<section className="conversion-results"><h3>Batch {results.batch} recipient results</h3>{results.recipients.map(r=><p key={r.id}>Recipient {r.id}: {r.email} / {r.status} / {r.reason??'No failure'} / attempts {r.attempts}</p>)}{results.next?<button onClick={()=>run(async()=>setResults({batch:results.batch,...await api(courseId,'/recipients?batch='+results.batch+'&after='+results.next)}))}>Next recipient results</button>:null}</section>:null}
   <fieldset><legend>Human delivery reconciliation</legend><label>Recipient ID<input value={recipientId} onChange={e=>setRecipientId(e.target.value)}/></label><label>Non-delivery evidence reference<input value={evidence} onChange={e=>setEvidence(e.target.value)}/></label><label><input type="checkbox" checked={nonDelivery} onChange={e=>setNonDelivery(e.target.checked)}/>Positive evidence proves no delivery occurred.</label><label><input type="checkbox" checked={reauthorize} onChange={e=>setReauthorize(e.target.checked)}/>I explicitly reauthorize this recipient attempt.</label><button disabled={busy||!nonDelivery||!reauthorize||!evidence||!recipientId} onClick={()=>run(async()=>{await post('/delivery-reconcile',{recipientId:Number(recipientId),provenNotDelivered:nonDelivery,reauthorize,evidenceReference:evidence});setNonDelivery(false);setReauthorize(false)})}>Reconcile and authorize retry</button></fieldset>
   <a href={`/admin/collections/conversion-journal?where[offering][equals]=${o?.id||0}`}>Review immutable journal</a>
  </section>:null}
  <nav className="conversion-actions conversion-navigation" aria-label="Wizard steps">{step>1?<button onClick={()=>setStep(step-1)}>Back</button>:null}<button onClick={()=>{setPreview(null);setPrepared(null);setStep(1)}}>Back to draft</button><button className="conversion-danger" disabled={busy||!o} onClick={()=>run(()=>command('cancel'))}>Cancel and close access</button><button disabled={busy} onClick={()=>run(refresh)}>Refresh</button></nav>
 </section>
}
