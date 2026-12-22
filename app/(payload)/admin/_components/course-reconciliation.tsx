'use client'
import {Button,Pill,ConfirmationModal,useModal,useAuth,useDocumentInfo,useFormModified,useFormProcessing} from '@payloadcms/ui'
import {useCallback,useEffect,useRef,useState} from 'react'
import {policyLabels,syncMessages,syncSuccess,type SyncStatus} from '../../../../offering/admin-sync-contract'
import './course-reconciliation.css'
const modalSlug='course-waitlist-sync'
export function CourseReconciliation() {
  const {user}=useAuth(),{id,data}=useDocumentInfo()
  if(user?.role!=='admin'||user.disabled)return null
  return <ReconciliationPanel key={String(id)+':'+String(data?.updatedAt)}/>
}
function ReconciliationPanel() {
  const {user}=useAuth()
  const {id,data,documentIsLocked}=useDocumentInfo()
  const modified=useFormModified(),processing=useFormProcessing()
  const {openModal,closeModal}=useModal()
  const [status,setStatus]=useState<SyncStatus|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true)
  const [error,setError]=useState(''),[notice,setNotice]=useState('')
  const submitting=useRef(false),generation=useRef(0),button=useRef<HTMLDivElement>(null)
  const authorized=user?.role==='admin'&&!user.disabled
  const endpoint='/admin/api/course-reconciliation/'+encodeURIComponent(String(id))
  const read=useCallback(async(signal?:AbortSignal)=>{
    const response=await fetch(endpoint,{credentials:'same-origin',cache:'no-store',signal})
    if (!response.ok) throw new Error('Status unavailable')
    return await response.json() as SyncStatus
  },[endpoint])
  useEffect(()=>{
    const controller=new AbortController(),current=++generation.current
    if (authorized&&id) read(controller.signal).then(result=>{if(current===generation.current)setStatus(result)})
      .catch(()=>{if(!controller.signal.aborted&&current===generation.current)setError('Unable to load status. Refresh and try again.')})
      .finally(()=>{if(!controller.signal.aborted&&current===generation.current)setLoading(false)})
    else Promise.resolve().then(()=>{if(!controller.signal.aborted)setLoading(false)})
    return ()=>{generation.current=current+1;controller.abort();closeModal(modalSlug)}
  },[id,authorized,read,closeModal])
  if (!authorized) return null
  const disabled=!id||loading||busy||modified||processing||!!documentIsLocked||!status?.eligible
  const reason=!id?'Save this course before synchronization.':modified?'Save or discard course changes before synchronization.':documentIsLocked?'This course is locked by another operator.':loading?'Loading offering and waitlist status.':status?.blockers.map(code=>syncMessages[code]).join(' ')
  const restoreFocus=()=>requestAnimationFrame(()=>button.current?.querySelector('button')?.focus())
  async function sync() {
    // Confirmation can stay open while the form changes; check again at submission.
    if (submitting.current||disabled||!status) {closeModal(modalSlug);return}
    submitting.current=true;setBusy(true);setError('');setNotice('')
    const current=generation.current
    closeModal(modalSlug)
    try {
      const response=await fetch(endpoint,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({slug:data?.slug,expectedVersion:status.version})})
      const result=await response.json()
      if(current!==generation.current)return
      if (!response.ok) {
        setError(response.status===409?syncMessages.stale_state:'Unable to synchronize. Try again.')
        setStatus(await read());return
      }
      if (result.ok!==true||typeof result.changed!=='boolean'||!result.status) throw new Error('Uncertain result')
      setStatus(result.status);setNotice(syncSuccess(result.changed))
    } catch {
      if(current!==generation.current)return
      setError('Unable to synchronize. Try again.')
      // A lost response can follow a committed transaction; refresh without claiming success.
      try {const fresh=await read();if(current===generation.current)setStatus(fresh)} catch {if(current===generation.current)setStatus(null)}
    } finally {
      submitting.current=false
      if(current===generation.current){setBusy(false);restoreFocus()}
    }
  }
  return <section className="course-reconciliation" dir="ltr" aria-label="Offering and waitlist" aria-busy={loading||busy}>
    <h3>Offering and waitlist</h3>
    {status&&<>
      <div className="course-reconciliation__badges"><Pill>{status.reconciled?'Reconciled':'Pending reconciliation'}</Pill><Pill>{status.policyMode?policyLabels[status.policyMode]:'Not configured'}</Pill><Pill>{status.effectiveActive?'Active':'Blocked'}</Pill></div>
      <p>Commerce: {status.commerceMode}. Commerce revision: {status.commerceRevision}. Policy revision: {status.policyRevision}.</p>
      {!status.effectiveActive&&status.eligible&&<p>The course-level waitlist is not synchronized.</p>}
      <p>{status.cohortOverrides?'Cohort overrides are present and will remain unchanged.':'This action updates the course-level policy only. Cohort overrides remain unchanged.'}</p>
    </>}
    {reason&&<p id="course-reconciliation-reason">{reason}</p>}
    {error&&<p role="alert">{error}</p>}
    <p role="status" aria-live="polite">{notice}</p>
    <div ref={button}><Button type="button" buttonStyle="secondary" disabled={disabled} aria-describedby={reason?'course-reconciliation-reason':undefined} onClick={()=>openModal(modalSlug)}>{busy?'Syncing…':'Sync waitlist'}</Button></div>
    <ConfirmationModal modalSlug={modalSlug} heading="Sync this course to waitlist?"
      body="Paid registration will remain unavailable. Existing enrollments will not change. No messages will be sent."
      confirmLabel="Sync waitlist" confirmingLabel="Syncing…" cancelLabel="Cancel" onConfirm={sync} onCancel={restoreFocus}/>
  </section>
}
