import {bindMasaCancellationPolicy} from '../content/masa-cancellation-copy.ts'
import copy from '../content/masa-payment-approved-copy.json' with {type:'json'}
export const masaReturnCopy = {...copy.return, paid: {...copy.return.paid, body: bindMasaCancellationPolicy(copy.return.paid.body)}}
export const masaCourseLinkLabel = copy.courseLinkLabel
const escape = (value:string) => value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
export function masaEmailDate(value:string|Date) {
  return new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem',dateStyle:'full',timeStyle:'short'}).format(new Date(value))
}
export function renderMasaPaymentEmail(kind:'opening'|'confirmation',input:{firstName?:string|null;courseTitle:string;startsAt:string|Date;priorityExpiresAt?:string|Date;link:string}) {
  const template=copy[kind]
  const values:Record<string,string>={firstName:input.firstName?.trim()||'',courseTitle:input.courseTitle,startsAt:masaEmailDate(input.startsAt),paymentLink:input.link,courseLink:input.link}
  if(kind==='opening') {
    if(!input.priorityExpiresAt)throw Error('Masa opening requires priority expiry')
    values.priorityExpiresAt=masaEmailDate(input.priorityExpiresAt)
  }
  const bind=(text:string)=>text.replace(/\{\{(\w+)\}\}/g,(_match,key:string)=>{
    if(!(key in values))throw Error('Unknown Masa payment template variable')
    return values[key]
  })
  const body=bindMasaCancellationPolicy(values.firstName?template.body:template.body.replace('היי {{firstName}},',copy.greeting))
  const text=bind(body),subject=bind(template.subject)
  const htmlBody=escape(body).replace(/\{\{(\w+)\}\}/g,(_match,key:string)=>{
    if(!(key in values))throw Error('Unknown Masa payment template variable')
    const value=escape(values[key])
    return key==='paymentLink'||key==='courseLink'?'<a href="'+value+'">'+value+'</a>':value
  })
  return {subject,text,html:'<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><body>'+htmlBody.split('\n\n').map(p=>'<p>'+p.replaceAll('\n','<br>')+'</p>').join('')+'</body></html>'}
}
