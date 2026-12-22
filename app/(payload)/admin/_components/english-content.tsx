'use client'
import {useDocumentInfo,useFormFields,TextField} from '@payloadcms/ui'
import {type ComponentProps} from 'react'
/** Never put stored multilingual content into an input, tooltip, accessible name or patch. */
export function EnglishContentPlaceholder({field}:{path?:string;field?:{label?:unknown}}) {
  const {id,collectionSlug,data}=useDocumentInfo()
  const preview=collectionSlug==='courses'&&typeof data?.slug==='string'&&/^(?=.*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.slug)?'/courses/'+encodeURIComponent(data.slug):null
  return <p className="field-description"><strong>{typeof field?.label==='string'&&!/[\u0590-\u05ff]/.test(field.label)?field.label:'Content'}: </strong>Content is preserved. Multilingual content editing is unavailable in this Admin release.{id?` Record ${id}.`:''}{preview&&<> <a href={preview} target="_blank" rel="noreferrer">Public preview</a></>}</p>
}
export function EnglishRecordCell({rowData,cellData}:{rowData?:{id?:unknown};cellData?:unknown}) {
  const text=typeof cellData==='number'||typeof cellData==='boolean'?String(cellData):typeof cellData==='string'&&!/[\u0590-\u05ff]/.test(cellData)?cellData:null
  return <span>{text??(rowData?.id?`Record ${String(rowData.id)}`:'Content preserved')}</span>
}

/** Explicitly classified operational identifiers retain the native editor when English-safe. */
export function EnglishOperationalText(props:ComponentProps<typeof TextField>) {
  const value=useFormFields(([fields])=>fields[props.path]?.value)
  if(typeof value==='string'&&/[\u0590-\u05ff]/.test(value))return <EnglishContentPlaceholder path={props.path} field={props.field}/>
  return <TextField {...props}/>
}
