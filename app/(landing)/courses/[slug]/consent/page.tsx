import {publicLinkProps} from '../../../../../site/link-policy'
import {COUPON_ERRORS} from '../../../../../landing/coupon-errors'
import {consentCheckboxLabel} from '../../../../../landing/consent-label'
import {growMakeFeatureEnabled,growMakeMobileRequired} from '../../../../../offering/grow-make-config'
import {paymentSimulationEnabled} from '../../../../../simulation/config'
import {simulationLearner} from '../../../../../simulation/policy'
import {headers} from 'next/headers'
import {transaction} from '../../../../../conversion/store'
import {publicConversionAccess} from '../../../../../conversion/public-checkout'
import {loadPublicOffering, offeringMetadata} from '../../../../../site/seo-content'
import {cookies} from 'next/headers'
import {redirect} from 'next/navigation'
import {freshScreeningPass,screeningCookie} from '../../../../../offering/screening'
import {notFound} from 'next/navigation'
import {csrfToken} from '../../../../../offering/request'
import {landingAsset,scholarshipFieldLabel} from '../../../../../landing/site'
export const dynamic='force-dynamic'
export async function generateMetadata({params}:{params:Promise<{slug:string}>}) {
 return offeringMetadata((await params).slug, 'consent')
}
export default async function GenericConsent({params,searchParams}:{params:Promise<{slug:string}>;searchParams?:Promise<{coupon?:string;intent?:string}>}) {
 const {slug}=await params,data=await loadPublicOffering(slug)
 if (!data) notFound()
 const {course,consent}=data
 if(slug==='masa-banishima'&&paymentSimulationEnabled()){
  const {user}=await data.payload.auth({headers:await headers()});let simulationAllowed=false
  try{await simulationLearner(data.payload.db.pool,user);simulationAllowed=true}catch{/* Ordinary learners retain the approved flow. */}
  if(simulationAllowed)redirect('/courses/masa-banishima/payment-simulation')
 }
 let offering=data.offering
 if(course.conversion){const {user}=await data.payload.auth({headers:await headers()});if(!user)redirect('/login?next='+encodeURIComponent('/courses/'+slug+'/consent'));try{await transaction(data.payload.db.pool,db=>publicConversionAccess(db,course.id,user));offering={...offering,state:'open'}}catch{offering={...offering,state:'closed'}}}
 const intentId=(await searchParams)?.intent
 if(intentId){
  if(!/^[a-f0-9-]{36}$/i.test(intentId))notFound()
  const {user}=await data.payload.auth({headers:await headers()})
  if(!user)redirect('/login?next='+encodeURIComponent('/courses/'+slug+'/consent?intent='+intentId))
  if(user.role!=='learner'||user.disabled)notFound()
  const {rows:[intent]}=await data.payload.db.pool.query(`SELECT i.expected_amount_minor,b.payment_url FROM checkout_intents i
   JOIN courses c ON c.id=i.course_id JOIN grow_make_link_bindings b ON b.intent_id=i.id
   WHERE i.id=$1 AND c.slug=$2 AND i.learner_id=$3 AND i.status='created' AND i.expires_at>now() AND i.currency='ILS'`,[intentId,slug,user.id])
  if(!intent)notFound()
  return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
   <main id="learner-main" className="consent-main" dir="rtl"><section className="consent-card frame"><h1>{course.title}</h1>
   <p>{new Intl.NumberFormat('he-IL',{style:'currency',currency:'ILS'}).format(Number(intent.expected_amount_minor)/100)}</p>
   <a className="button primary" href={intent.payment_url} {...publicLinkProps(intent.payment_url)}>המשך לתשלום</a>
   </section></main></>
 }
 const mobileRequired=growMakeMobileRequired()
 if(growMakeFeatureEnabled()){const {user}=await data.payload.auth({headers:await headers()});if(!user)redirect('/login?next='+encodeURIComponent('/courses/'+slug+'/consent'))}
 const secret=process.env.PAYLOAD_SECRET||''
 if(offering.state==='open'&&course.landing.screeningPolicy&&!await freshScreeningPass(data.payload.db.pool,(await cookies()).get(screeningCookie(slug))?.value,slug,course.id,course.landing.screeningPolicy,secret))redirect(`/courses/${encodeURIComponent(slug)}/screening`)
 const ready=offering.state==='open'&&consent&&secret.length>=32
 return <><link rel="stylesheet" href={landingAsset('design.css')}/><link rel="stylesheet" href={landingAsset('consent.css')}/>
 <main id="learner-main" className="consent-main" dir="rtl"><section className="consent-card frame">
 <h1>{course.title}</h1><h2>אישור והרשמה לתשלום</h2>
 {(!ready||!offering.checkoutReady)&&<p>ההרשמה לתשלום אינה זמינה כרגע. אפשר לנסות שוב מאוחר יותר.</p>}
 {(await searchParams)?.coupon==='unavailable'&&<p role="alert">{COUPON_ERRORS.invalid}</p>}
 {ready&&<form id="consent-form" className="consent-form" method="post" action={`/courses/${encodeURIComponent(slug)}/consent/submit`}>
 <input type="hidden" name="csrf" value={csrfToken(slug,secret)}/><input type="hidden" name="consentRevision" value={course.landing.consentRevision!}/>
 {typeof consent.checkboxLabel==='string'&&consent.checkboxLabel.trim()&&<p style={{whiteSpace:'pre-wrap'}}>{String(consent.wording)}</p>}
 <label className="consent-safety"><input type="checkbox" name="safety" value="on" required/>{consentCheckboxLabel(consent as {wording:unknown;checkboxLabel?:unknown})}</label>
 <label className="consent-marketing"><input type="checkbox" name="marketing" value="on"/>{String(consent.marketingWording)}</label>
 <label>שם פרטי<input type="text" name="firstName" autoComplete="given-name" required maxLength={80}/></label>
 <label>שם משפחה<input type="text" name="lastName" autoComplete="family-name" required maxLength={80}/></label>
 <label>אימייל<input type="email" name="email" autoComplete="email" dir="ltr" required maxLength={160}/></label>
 <label>טלפון {!mobileRequired&&<span className="consent-optional">(רשות)</span>}<input required={mobileRequired} type="tel" name="phone" autoComplete="tel" dir="ltr" maxLength={30}/></label>
 <label>{scholarshipFieldLabel}<input type="text" name="scholarshipCode" dir="ltr" maxLength={40} required={!offering.checkoutReady}/></label>
 <button className="button primary" type="submit">{offering.checkoutReady?'המשך לתשלום':scholarshipFieldLabel}</button>{offering.checkoutReady&&<span className="cta-price">{offering.priceLabel}</span>}
 </form>}
 <a href={`/courses/${encodeURIComponent(slug)}`}>חזרה לדף הקורס</a>
 </section></main></>
}
