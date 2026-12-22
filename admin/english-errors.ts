import type {AfterErrorHook} from 'payload'
/** Keep legacy validation hooks from leaking untranslated errors into English Admin forms. */
export const englishAdminErrors:AfterErrorHook=({req,result})=>{
  if (req.user?.role!=='admin'||!result) return
  const replace=(value:unknown):unknown=>{
    if(typeof value==='string')return /[\u0590-\u05ff]/.test(value)?'Unable to save. Check the course settings and try again.':value
    if(Array.isArray(value))return value.map(replace)
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,replace(item)]))
    return value
  }
  return {response:replace(result) as typeof result}
}
