import type {AfterErrorHook} from 'payload'
/** Keep legacy validation hooks from leaking untranslated errors into English Admin forms. */
export const englishAdminErrors:AfterErrorHook=({req,result})=>{
  let adminLogin=false
  try {
    const request=new URL(req.url!),referrer=new URL(req.headers.get('referer')||'')
    adminLogin=request.pathname==='/admin/api/users/login'&&referrer.origin===(process.env.SERVER_URL||req.payload.config.serverURL)&&referrer.pathname==='/admin/login'
  } catch { /* Missing referrer does not change public authentication copy. */ }
  if ((!adminLogin&&req.user?.role!=='admin')||!result) return
  const replace=(value:unknown):unknown=>{
    if(typeof value==='string')return /[\u0590-\u05ff]/.test(value)?'Unable to complete this request. Check your details and try again.':value
    if(Array.isArray(value))return value.map(replace)
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,replace(item)]))
    return value
  }
  return {response:replace(result) as typeof result}
}
