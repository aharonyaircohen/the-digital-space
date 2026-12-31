'use client'
import {masaSlug} from '../../../../../waitlist/masa-copy.ts'
import {masaShare,masaShareHref} from '../../../../../waitlist/masa-share.ts'
import {EmphasisText} from '../../../../../site/emphasis'
import {useEffect,useRef,useState, type FormEvent} from 'react'
import type {waitlistFormProfile} from '../../../../../waitlist/course-profile'
import {waitlistCopy as copy} from '../../../../../waitlist/copy.ts'
export function WaitlistForm({slug,cohortKey,confirmation,confirmed=false,attribution={},profile,description,formHint,submitNote}: {formHint?:string;submitNote?:string;description?:string;profile?: ReturnType<typeof waitlistFormProfile>;slug:string;cohortKey?:string;confirmation:string;confirmed?:boolean;attribution?:Record<string,string>}) {
  const [done,setDone]=useState(confirmed),[busy,setBusy]=useState(false),[error,setError]=useState(''),[invalid,setInvalid]=useState(false)
  const heading=useRef<HTMLHeadingElement>(null), name=useRef<HTMLInputElement>(null),email=useRef<HTMLInputElement>(null)
  useEffect(()=>{
    if(!done)return
    heading.current?.focus({preventScroll:true})
    heading.current?.closest('.waitlist-card')?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  },[done])
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form=event.currentTarget
    setError('');setInvalid(false);setBusy(true)
    try {
      const response=await fetch(form.action,{method:'POST',headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(new FormData(form) as unknown as Record<string,string>)})
      if (response.ok) {setDone(true);return}
      const invalid=response.status===422
      setInvalid(invalid)
      setError(invalid?(profile?.invalid ?? copy.invalid):response.status===429?copy.rate:response.status===409?copy.closed:copy.retry)
      if (invalid) (name.current?.value.trim()?email.current:name.current)?.focus()
    } catch {setError(copy.retry)} finally {setBusy(false)}
  }
  const descriptionText = profile && description ? <p>{done ? description.split('. ')[0] + '.' : description}</p> : null
  if (done) return <>{descriptionText}<section className="waitlist-confirmation" role="status" aria-live="polite"><h2 ref={heading} tabIndex={-1}><EmphasisText text={confirmation}/></h2></section>{slug===masaSlug && <div className="waitlist-share" dir="rtl"><p>{masaShare.prompt}</p><a className="button primary" href={masaShareHref} target="_blank" rel="noopener noreferrer">{masaShare.label}</a></div>}</>
  return <>{descriptionText}<form className="waitlist-form" action={'/courses/'+encodeURIComponent(slug)+'/waitlist/submit'} method="post" onSubmit={send} aria-busy={busy}>
    <input type="hidden" name="source" value={attribution.source||'course_page'}/>
    {Object.entries(attribution).filter(([key])=>key!=='source').map(([key,value])=><input key={key} type="hidden" name={key} value={value}/>)}
    {cohortKey?<input type="hidden" name="cohortKey" value={cohortKey}/>:null}
    {(formHint || !profile) && <p id="waitlist-hint">{formHint || copy.hint}</p>}
    {error?<p id="waitlist-error" role="alert">{error}</p>:null}
    <label htmlFor="waitlist-name">{profile?.name ?? copy.name}</label>
    <input ref={name} id="waitlist-name" name="fullName" autoComplete="name" required maxLength={120} aria-invalid={invalid} aria-describedby={invalid?'waitlist-error':undefined}/>
    <label htmlFor="waitlist-email">{profile?.email ?? copy.email}</label>
    <input ref={email} id="waitlist-email" type="email" required={!!profile} name="email" autoComplete="email" inputMode="email" dir="ltr" maxLength={254} aria-invalid={invalid} aria-describedby={[!profile && 'waitlist-hint', invalid && 'waitlist-error'].filter(Boolean).join(' ') || undefined}/>
    {!profile && <><label htmlFor="waitlist-phone">{copy.phone}</label>
      <input id="waitlist-phone" type="tel" name="phone" autoComplete="tel" inputMode="tel" dir="ltr" placeholder="050-0000000" maxLength={40} aria-describedby="waitlist-hint"/></>}
    <div hidden aria-hidden="true"><label>Website<input name="honeypot" tabIndex={-1} autoComplete="off"/></label></div>
    {!profile && <p>{copy.purpose}</p>}
    {profile ? <div className="waitlist-submit"><button type="submit" disabled={busy}>{profile.cta}</button>{profile.price ? <bdi>{profile.price}</bdi> : null}</div> : <button type="submit" disabled={busy}>{copy.cta}</button>}
    {submitNote ? <p className="waitlist-submit-note">{submitNote}</p> : null}
    <span role="status" aria-live="polite">{busy?'…':''}</span>
  </form></>
}
