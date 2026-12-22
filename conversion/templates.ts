import {createHash} from 'node:crypto'
import {approvedTemplates,approvedGreeting,templateVersion,sourceDigest} from './templates/approved.ts'
import {fail} from './policy.ts'
export {approvedTemplates,templateVersion,sourceDigest}
export const snapshotDigest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
export function registrationLink(origin:string,slug:string) {
  const base=new URL(origin)
  if ((base.protocol!=='https:' && !(base.protocol==='http:'&&base.hostname==='127.0.0.1')) || base.username || base.password || base.search || base.hash || base.pathname!=='/') fail('invalid_origin',422)
  return new URL('/courses/'+encodeURIComponent(slug)+'/consent',base).href
}
export function renderConversion(kind:'opening'|'reminder', input:{courseTitle:string;firstName:string;deadline:string;link:string}) {
  if(Object.values(input).some(value=>/[\u0000-\u001f\u007f]/.test(value)))fail('unsafe_template_value',422)
  if (!input.courseTitle.trim() || !input.deadline.trim()) fail('missing_template_value',422)
  const u=new URL(input.link)
  if ((u.protocol!=='https:' && !(u.protocol==='http:'&&u.hostname==='127.0.0.1')) || u.search || u.hash || u.username || u.password) fail('unsafe_registration_link',422)
  const template=approvedTemplates[kind==='opening'?0:1]
  // The fallback replaces the complete approved greeting, including punctuation.
  const body=input.firstName.trim()?template.body:template.body.replace(template.body.slice(0,template.body.indexOf('\n')),approvedGreeting)
  const bind=(s:string)=>s.replaceAll('{{firstName}}',input.firstName.trim()).replaceAll('[שם הקורס]',input.courseTitle).replaceAll('[תאריך/שעה]',input.deadline).replaceAll('[קישור להרשמה]',input.link)
  const subject=bind(template.subject),text=bind(body)
  if (/\{\{|\}\}|\[[^\]]+\]/.test(subject+text)) fail('unresolved_template_value',422)
  return {subject,text,html:'<!doctype html><html lang="he" dir="rtl"><body>'+text.split('\n\n').map(p=>'<p>'+escape(p).replaceAll('\n','<br>')+'</p>').join('')+'</body></html>'}
}
