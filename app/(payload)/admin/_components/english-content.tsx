'use client'
import {useDocumentInfo,useField,useForm} from '@payloadcms/ui'
import {useEffect} from 'react'
/** Never put stored multilingual content into an input, tooltip, accessible name or patch. */
export function EnglishContentPlaceholder({path,field}:{path?:string;field?:{label?:unknown}}) {
  const {id,collectionSlug,data}=useDocumentInfo()
  const {getFields,dispatchFields}=useForm()
  useField({path:path||'',disableFormData:true})
  useEffect(()=>{
    if (!path) return
    const updates=Object.fromEntries(Object.entries(getFields()).filter(([key])=>key===path||key.startsWith(path+'.')).map(([key,state])=>[key,{...state,disableFormData:true}]))
    dispatchFields({type:'UPDATE_MANY',formState:updates})
  },[path,getFields,dispatchFields])
  const preview=collectionSlug==='courses'&&typeof data?.slug==='string'&&/^(?=.*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.slug)?'/courses/'+encodeURIComponent(data.slug):null
  return <p className="field-description"><strong>{typeof field?.label==='string'&&!/[\u0590-\u05ff]/.test(field.label)?field.label:'Content'}: </strong>Content is preserved. Multilingual content editing is unavailable in this Admin release.{id?` Record ${id}.`:''}{preview&&<> <a href={preview} target="_blank" rel="noreferrer">Public preview</a></>}</p>
}
export function EnglishRecordCell({rowData,cellData}:{rowData?:{id?:unknown};cellData?:unknown}) {
  const text=typeof cellData==='number'||typeof cellData==='boolean'?String(cellData):typeof cellData==='string'&&!/[\u0590-\u05ff]/.test(cellData)?cellData:null
  return <span>{text??(rowData?.id?`Record ${String(rowData.id)}`:'Content preserved')}</span>
}
