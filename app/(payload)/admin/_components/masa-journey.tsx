'use client'
import {useState} from 'react'
type Captured={kind:string;to:string;subject:string;text:string;html:string;capturedAt:string}
/** Staging capture and synthetic signup share one operator surface. No provider send. */
export function MasaJourneyPanel(){
 const [enabled,setEnabled]=useState(false),[captures,setCaptures]=useState<Captured[]>([]),[result,setResult]=useState(''),[busy,setBusy]=useState(false),[login,setLogin]=useState('')
 const [publish,setPublish]=useState(false)
 const [course,setCourse]=useState('8'),[cohort,setCohort]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[email,setEmail]=useState('')
 async function run(action?:string){
  setBusy(true)
  try{
   if(action==='open'){
    const base='/admin/api/waitlist-conversion/courses/'+encodeURIComponent(course)
    const workspace=await fetch(base,{credentials:'same-origin',cache:'no-store'});const state=await workspace.json()
    if(!workspace.ok)throw Error('Workspace unavailable')
    const response=await fetch(base+'/journey-open',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({commandId:crypto.randomUUID(),expectedRevision:Number(state.offering?.revision||0),cohortId:Number(cohort),startsAt:new Date(start).toISOString(),endsAt:new Date(end).toISOString(),csrf:state.csrf,publishReviewedCourse:publish})})
    setResult(JSON.stringify(await response.json(),null,2));return
   }
   const response=await fetch('/admin/api/masa-journey',{credentials:'same-origin',cache:'no-store',...(action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action==='account'?{action,email}:{action})}:{})})
   const data=await response.json();if(!response.ok)throw Error(data.error||'Operation failed')
   if(!action){setEnabled(data.enabled);setCaptures(data.captures)}else{setResult(JSON.stringify(data,null,2));setLogin(data.login||'')}
  }catch(error){setResult((error as Error).message)}finally{setBusy(false)}
 }
 return <section aria-label="Masa Staging journey" dir="ltr" style={{marginBlock:24}}>
 <h2>Masa Staging journey</h2><button disabled={busy} onClick={()=>run()}>Load captured emails</button>
 {enabled&&<><p>TEST copy only. No emails leave this server. Set dates and open manually, then approve readiness above and capture invitations.</p>
 <fieldset disabled={busy}><legend>Manual date and invitation opening</legend>
 <label>Course ID <input value={course} onChange={e=>setCourse(e.target.value)}/></label>
 <label>Cohort ID <input value={cohort} onChange={e=>setCohort(e.target.value)}/></label>
 <label>Starts (local operator time) <input type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></label>
 <label>Ends (local operator time) <input type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></label>
 <label><input type="checkbox" checked={publish} onChange={e=>setPublish(e.target.checked)}/>Publish the reviewed course for enrolled learners (lessons retain their own publication settings)</label>
 <button disabled={!cohort||!start||!end} onClick={()=>run('open')}>Set dates and open invitations</button>
 <button onClick={()=>run('capture')}>Capture date emails after readiness approval</button></fieldset>
 <fieldset disabled={busy}><legend>Synthetic invited account (Admin only)</legend>
 <label>Invited example.com email <input type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label>
 <button disabled={!email} onClick={()=>run('account')}>Create one-time invited signup link</button>
 <p>Copy the one-time link to a separate private browser. It expires in five minutes and creates an account through the invitation check. No enrollment is granted.</p>{login&&<p><a href={login} rel="noreferrer">TEST — Invited signup</a></p>}</fieldset></>}
 <output style={{whiteSpace:'pre-wrap'}}>{result}</output>
 {captures.map((email,index)=><details key={index}><summary>{email.kind} — {email.to} — {email.subject}</summary><p>{email.capturedAt}</p><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{email.text}</pre><iframe title={'Captured email '+index} sandbox="" srcDoc={email.html} style={{width:'100%',height:320,border:'1px solid currentColor'}}/></details>)}
 </section>
}
