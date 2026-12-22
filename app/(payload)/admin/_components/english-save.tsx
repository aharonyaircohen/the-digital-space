'use client'
import {Button,useConfig,useDocumentInfo,useForm,useFormModified,useFormProcessing,useHotkey,useEditDepth} from '@payloadcms/ui'
import {englishAdminPatch} from '../../../../admin/english-patch'
/** Native settings save with a presentation-only patch boundary, including keyboard saves. */
export function EnglishAdminSave() {
  const {collectionSlug}=useDocumentInfo(),{config}=useConfig()
  const {getData,submit}=useForm(),modified=useFormModified(),processing=useFormProcessing(),editDepth=useEditDepth()
  const collection=config.collections.find(collection=>collection.slug===collectionSlug)
  const disabled=!modified||processing||!collection
  const save=()=>{if(!disabled&&collection)void submit({overrides:englishAdminPatch(collection.fields,getData())})}
  useHotkey({cmdCtrlKey:true,editDepth,keyCodes:['s']},event=>{event.preventDefault();save()})
  return <Button id="action-save" type="button" size="medium" disabled={disabled} onClick={save}>Save</Button>
}
