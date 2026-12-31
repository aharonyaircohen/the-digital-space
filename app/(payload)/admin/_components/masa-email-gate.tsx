'use client'
import {MasaJourneyPanel} from './masa-journey'
import {useState} from 'react'

/** Deliberately small operator panel. Template copy approval stays in Course emails. */
export function MasaEmailGate() {
 const [cohort,setCohort]=useState('')
 const [source,setSource]=useState('')
 const [result,setResult]=useState('')
 const [busy,setBusy]=useState(false)
 async function run(action?:'approve'|'revoke'|'draft') {
  setBusy(true)
  try {
   const response=await fetch(`/admin/api/masa-email-gate/${encodeURIComponent(cohort)}`,{
    method:action?'POST':'GET',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},
    ...(action?{body:JSON.stringify(action==='draft'?{...JSON.parse(source),action}:{action})}:{}),
   })
   setResult(JSON.stringify(await response.json(),null,2))
  }catch{setResult('Operation failed. Check the cohort ID and source JSON.')}
  finally{setBusy(false)}
 }
 return <section aria-label="Masa email gate" style={{marginBlock:24}}>
  <h2>Masa email gate</h2>
  <p>Inspect counts before approving readiness. First approval fixes the enrollment cutoff; earlier enrollments remain blocked. Approve draft copy separately in Course emails.</p>
  <label>Cohort ID <input aria-label="Cohort ID" type="number" min="1" value={cohort} onChange={e=>setCohort(e.target.value)}/></label>
  <div style={{display:'flex',flexWrap:'wrap',gap:12,marginBlock:12}}>
   <button disabled={busy||!cohort} onClick={()=>run()}>Dry run</button>
   <button disabled={busy||!cohort} onClick={()=>run('approve')}>Approve readiness</button>
   <button disabled={busy||!cohort} onClick={()=>run('revoke')}>Revoke readiness</button>
  </div>
  <label style={{display:'grid',gap:8}}>Admin supplied draft source (JSON)
   <textarea aria-label="Draft source JSON" rows={8} value={source} onChange={e=>setSource(e.target.value)} style={{width:'100%',maxWidth:700}}/>
  </label>
  <p>Required: key, subject, body, trigger (enrollment or scheduled), offsetHours from cohort start, windowHours. Optional: requiresLesson (ID). No copy is generated.</p>
  <button disabled={busy||!cohort||!source} onClick={()=>run('draft')}>Create unapproved draft</button>
  <output style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{result}</output>
 <MasaJourneyPanel/>
 </section>
}
