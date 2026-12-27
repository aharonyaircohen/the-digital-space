'use client'
import {useDocumentInfo} from '@payloadcms/ui'
import {useRouter} from 'next/navigation'
import {useState} from 'react'
export function RevisionTools() {
  const router=useRouter()
  const {id}=useDocumentInfo()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  if(!id)return null
  return <div>
    <button className="btn btn--style-secondary" type="button" disabled={busy} onClick={async()=>{
      setBusy(true);setError('')
      try {
        const result=await fetch('/admin/api/survey-revision-fork',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:id})})
        if(!result.ok)throw new Error('Could not create a draft revision.')
        const draft=await result.json()
        router.push(`/admin/collections/survey-revisions/${draft.id}`)
      } catch {setError('Could not create a draft revision.');setBusy(false)}
    }}>Create draft revision</button>
    <a href={`/admin/api/survey-responses-report?revision=${encodeURIComponent(String(id))}`}>Responses</a>{' '}
    <a href={`/admin/api/survey-responses-report?revision=${encodeURIComponent(String(id))}&export=csv`}>Export CSV</a>
    {error&&<p role="alert">{error}</p>}
  </div>
}

function ReportTools({filter}: {filter:'survey'|'assignment'}) {
  const {id}=useDocumentInfo()
  const [filters,setFilters]=useState<Record<string,string>>({})
  const [count,setCount]=useState<number>()
  const [error,setError]=useState('')
  if(!id)return null
  const params=new URLSearchParams(Object.entries(filters).filter(([,value])=>value))
  params.set(filter,String(id))
  const url=`/admin/api/survey-responses-report?${params}`
  return <div>
    <details><summary>Report filters</summary>
      {['survey','revision','assignment','course','lesson','response','stage','from','to','preview'].filter(key=>key!==filter).map(key=><label key={key} style={{display:'block'}}>
        {key.charAt(0).toUpperCase() + key.slice(1)}{' '}<input name={key} value={filters[key] ?? ''} onChange={event=>setFilters(current=>({...current,[key]:event.target.value}))}/>
      </label>)}
    </details>
    <button className="btn btn--style-secondary" type="button" onClick={async()=>{
      try {
        const response=await fetch(url,{cache:'no-store'})
        if(!response.ok)throw new Error('Could not load the report.')
        const result=await response.json();setCount(result.total);setError('')
      } catch {setError('Could not load the report.')}
    }}>Count responses</button>
    {count!==undefined&&<p role="status">{count}</p>}
    <a href={url}>Response details</a>{' '}<a href={`${url}&export=csv`}>Export CSV</a>
    {error&&<p role="alert">{error}</p>}
  </div>
}
export function SurveyTools(){return <ReportTools filter="survey"/>}
export function AssignmentTools(){return <ReportTools filter="assignment"/>}
