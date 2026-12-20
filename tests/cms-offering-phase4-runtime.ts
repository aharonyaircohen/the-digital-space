import {ensureLocalOfferingSchema} from '../offering/local-schema.ts'
import {redeemFullDiscountCoupon} from '../landing/redeem.ts'
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
import {resolveCourseOffering,decimalToMinor} from '../offering/domain.ts'
import {readOffering,createCheckoutIntent,reconcileOffering,intentReceiptReason} from '../offering/store.ts'
import {verifyOfferingReceipt} from '../offering/verification.ts'
import {inTransaction} from '../database/transaction.ts'
import {growNotification} from '../grow/notification.ts'
import {intakeGrow} from '../grow/intake.ts'
import {growHash} from '../grow/token.ts'
import {safetyWording,safetyWordingVersion} from '../landing/site.ts'
import {marketingOptInWording,marketingOptInVersion} from '../landing/marketing-opt-in.ts'
const u=new URL(process.env.DATABASE_URL||'')
if(u.hostname!=='127.0.0.1'||!/^\/cms_phase4(?:_[a-z0-9_]+)?$/.test(u.pathname)||process.env.EMAIL_SENDING_ENABLED!=='false')throw new Error('Owned disposable cms_phase4 DB only')
console.log('Phase4 proof: initializing owned Payload schema')
const payload=await getPayload({config}),db=payload.db.pool
console.log('Phase4 proof: initialized')
try {
 const admin=await payload.create({collection:'users',data:{email:'admin@proof.invalid',name:'Synthetic fixture',role:'admin',disabled:false,password:'Disposable phase4 fixture only 123!',testUser:true}})
 const policy=await payload.create({collection:'offering-policies',user:admin,overrideAccess:false,data:{key:'phase4-consent',kind:'consent',snapshot:{wording:safetyWording,wordingVersion:safetyWordingVersion,marketingWording:marketingOptInWording,marketingWordingVersion:marketingOptInVersion},approvalReference:'Synthetic fixture of existing approved copy'}})
 await assert.rejects(payload.update({collection:'offering-policies',id:policy.id,user:admin,overrideAccess:false,data:{approvalReference:'rewrite'}}))
 const course=await payload.create({collection:'courses',data:{slug:'synthetic-zero-code',title:'Synthetic fixture',format:'document',state:'draft',commerce:{priceMinor:52000,currency:'ILS',growPageUrl:'https://pay.grow.link/synthetic',growPageId:'fixture-page',registrationMode:'open'},landing:{enabled:true,published:true,heroTitle:'Synthetic fixture',lead:'Synthetic proof only',consentRevision:policy.key}}})
 const fresh=(await readOffering(db,course.slug!))!
 assert.equal(fresh.commerce!.verificationPolicy,'intentRequired')
 assert.equal(fresh.commerce!.reconciled,true)
 assert.equal(resolveCourseOffering(fresh).state,'open','learner draft is independent')
 assert.equal(resolveCourseOffering(fresh).checkoutReady,false,'no invented provider adapter')
 const initial=fresh.commerce!.revision!
 await Promise.all([db.query('UPDATE courses SET commerce_price_minor=53000 WHERE id=$1',[course.id]),db.query('UPDATE courses SET commerce_price_minor=54000 WHERE id=$1',[course.id])])
 const changed=(await readOffering(db,course.slug!))!
 assert.equal(changed.commerce!.revision,initial+2)
 assert.equal(decimalToMinor((await db.query('SELECT grow_expected_sum FROM courses WHERE id=$1',[course.id])).rows[0].grow_expected_sum),changed.commerce!.priceMinor)
 await assert.rejects(db.query("UPDATE courses SET commerce_verification_policy='legacyGrandfathered' WHERE id=$1",[course.id]),/irreversible/)
 await assert.rejects(db.query('UPDATE offering_policy_history SET expected_price_minor=1 WHERE course_id=$1',[course.id]),/immutable/)
 await db.query('UPDATE courses SET commerce_revision=1 WHERE id=$1',[course.id])
 assert.equal((await readOffering(db,course.slug!))!.commerce!.revision,initial+2,'server owns revision')
 await db.query('UPDATE courses SET grow_expected_sum=1 WHERE id=$1',[course.id])
 assert.equal(decimalToMinor((await db.query('SELECT grow_expected_sum FROM courses WHERE id=$1',[course.id])).rows[0].grow_expected_sum),changed.commerce!.priceMinor,'legacy price is only a projection')
 const fields={firstName:'Synthetic',lastName:'Fixture',email:'buyer@proof.invalid',phone:null,scholarshipCode:null,marketingOptIn:true}
 assert.equal((await createCheckoutIntent(db,{slug:course.slug!,fields,revision:policy.key,ip:'127.0.0.12'})).ok,false)
 assert.equal((await db.query('SELECT count(*)::int n FROM checkout_intents')).rows[0].n,0)
 assert.equal((await db.query('SELECT count(*)::int n FROM course_consents')).rows[0].n,0,'closed provider gate writes no consent')
 // Deliberately seed immutable accepted intent evidence to test the receipt boundary
 // independently of the intentionally unavailable provider reference adapter.
 const consent=(await db.query(`INSERT INTO course_consents(first_name,last_name,email,course_id,slug,wording_version,wording) VALUES('Synthetic','Fixture',$1,$2,$3,'v1',$4) RETURNING id`,[fields.email,course.id,course.slug,safetyWording])).rows[0]
 const intent=(await db.query(`INSERT INTO checkout_intents(course_id,commercial_revision,price_minor,currency,expected_page_id,consent_id,consent_revision,consent_snapshot,login_email,expires_at) VALUES($1,$2,52000,'ILS','fixture-page',$3,$4,$5,$6,now()+interval '30 minutes') RETURNING *`,[course.id,changed.commerce!.revision,consent.id,policy.key,JSON.stringify(policy.snapshot),fields.email])).rows[0]
 const receipt=growNotification({data:{transactionId:'synthetic-paid',statusCode:'2',sum:'520.00',paymentLinkProcessId:'fixture-page',payerEmail:fields.email,fullName:'Synthetic fixture'}}).receipt
 assert.equal(intentReceiptReason(intent,receipt,course.id,new Date().toISOString()),null)
 assert.equal(intentReceiptReason(intent,{...receipt,sum:'519.99'},course.id,new Date().toISOString()),'sum_mismatch')
 assert.equal(intentReceiptReason(intent,{...receipt,sum:'520.001'},course.id,new Date().toISOString()),'sum_mismatch')
 assert.equal(intentReceiptReason(intent,{...receipt,pageId:'wrong'},course.id,new Date().toISOString()),'page_mismatch')
 assert.equal(intentReceiptReason(intent,receipt,course.id+1,new Date().toISOString()),'course_mismatch')
 assert.equal(intentReceiptReason({...intent,expires_at:new Date(0)},receipt,course.id,new Date().toISOString()),'intent_expired')
 await db.query("UPDATE courses SET commerce_registration_mode='closed',commerce_price_minor=99000 WHERE id=$1",[course.id])
 assert.equal(intentReceiptReason(intent,receipt,course.id,new Date().toISOString()),null,'closure and later prices do not void an accepted intent')
 // Each malformed insert must fail in schema-push just as in migration mode.
 for (const [column,value] of [['course_id',999999],['consent_id',999999],['consent_revision','absent-policy'],['screening_id',999999],['screening_policy','absent-policy'],['payment_id',999999],['price_minor',-1],['currency','USD'],['status','invented']] as const) {
  const columns=['course_id','commercial_revision','price_minor','currency','expected_page_id','consent_id','consent_revision','consent_snapshot','login_email','expires_at',...(column==='screening_id'||column==='screening_policy'||column==='payment_id'||column==='status'?[column]:[])]
  const values:unknown[]=[course.id,changed.commerce!.revision,52000,'ILS','fixture-page',consent.id,policy.key,JSON.stringify(policy.snapshot),fields.email,new Date(Date.now()+1800000)]
  values[columns.indexOf(column)]=value
  await assert.rejects(db.query(`INSERT INTO checkout_intents(${columns.join(',')}) VALUES(${values.map((_,i)=>'$'+(i+1)).join(',')})`,values),/violates/)
 }
 await assert.rejects(db.query('INSERT INTO offering_policy_history(course_id,revision,policy) VALUES($1,$2,$3)',[course.id,initial,'intentRequired']),/unique/)
 await assert.rejects(db.query('UPDATE checkout_intents SET price_minor=1 WHERE id=$1',[intent.id]),/Immutable/)
 await assert.rejects(db.query('UPDATE course_consents SET wording=$2 WHERE id=$1',[consent.id,'rewrite']),/immutable/)
 const token='a'.repeat(64)
 await db.query('UPDATE courses SET grow_webhook_token_hash=$2 WHERE id=$1',[course.id,growHash(token)])
 const raw=Buffer.from(JSON.stringify({data:{transactionId:'phase4-missing-ref',statusCode:'2',sum:'999.00',paymentLinkProcessId:'fixture-page',payerEmail:fields.email,fullName:'Synthetic fixture'}}))
 assert.equal(await intakeGrow(db,token,raw,'application/json'),'needs_review','valid token/page/sum cannot downgrade intentRequired')
 assert.equal(await intakeGrow(db,token,raw,'application/json'),'duplicate')
 assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE course_id=$1',[course.id])).rows[0].n,0)
 // Migration fixture represents a row predating Phase4, not an ordinary new course.
 // Owner-only fixture setup is confined to this guarded disposable DB.
 const connection=await db.connect()
 let legacyId:number
 try {
  await connection.query('BEGIN')
  await connection.query('ALTER TABLE courses DISABLE TRIGGER offering_course_guard')
  legacyId=(await connection.query(`INSERT INTO courses(commerce_verification_policy,commerce_revision,commerce_reconciled,title,slug,state,format,grow_expected_sum,grow_page_id,grow_page_url) VALUES(NULL,0,false,'Legacy synthetic','legacy-synthetic','draft','document',5.50,'old-page','https://pay.grow.link/old') RETURNING id`)).rows[0].id
  await connection.query('ALTER TABLE courses ENABLE TRIGGER offering_course_guard')
  await connection.query(`INSERT INTO offering_migration_journal(course_id,original_course,prices,hashes) SELECT id,to_jsonb(c),'{"verification":"5.50","landing":"old display","journey":"old display"}','{"verification":"v","landing":"l","journey":"j"}' FROM courses c WHERE id=$1`,[legacyId])
  await connection.query('COMMIT')
 } catch(e){await connection.query('ROLLBACK');throw e} finally{connection.release()}
 await ensureLocalOfferingSchema(db)
 await ensureLocalOfferingSchema(db)
 const preExpansionReceipt={...receipt,sum:'5.50',pageId:'old-page'}
 assert.equal((await inTransaction(db,tx=>verifyOfferingReceipt(tx,legacyId!,preExpansionReceipt,'2020-01-01T00:00:00Z'))).reason,null,'expansion retains authenticated historical inbox compatibility before reviewed cutover')
 assert.equal((await inTransaction(db,tx=>verifyOfferingReceipt(tx,course.id,receipt,'2020-01-01T00:00:00Z'))).reason,'missing_reference','new intentRequired course never acquires legacy history')
 await reconcileOffering(db,{courseId:legacyId!,actor:'synthetic-admin',approvalReference:'synthetic-reviewed-manifest',hashes:{verification:'v',landing:'l',journey:'j'},priceMinor:550,growPageId:'old-page',growPageUrl:'https://pay.grow.link/old',effectiveConfig:{registrationOpen:false,datesAnnounced:false,introCutoff:null},policy:'legacyGrandfathered'})
 const before=(await db.query('SELECT clock_timestamp() time')).rows[0].time.toISOString()
 const oldReceipt={...receipt,sum:'5.50',pageId:'old-page'}
 assert.equal((await inTransaction(db,tx=>verifyOfferingReceipt(tx,legacyId!,oldReceipt,before))).reason,null)
 await db.query("UPDATE courses SET commerce_verification_policy='intentRequired' WHERE id=$1",[legacyId!])
 assert.equal((await inTransaction(db,tx=>verifyOfferingReceipt(tx,legacyId!,oldReceipt,before))).reason,null,'persisted pre-cutover inbox may reconcile late')
 assert.equal((await inTransaction(db,tx=>verifyOfferingReceipt(tx,legacyId!,oldReceipt,new Date().toISOString()))).reason,'missing_reference','newly arrived provider timestamp cannot be assumed')
 await assert.rejects(db.query("UPDATE offering_migration_journal SET prices='{}' WHERE course_id=$1",[legacyId!]))
 // Full-discount access remains independent of the unavailable paid adapter.
 await db.query("UPDATE courses SET commerce_registration_mode='open',landing_enabled=true,landing_published=true,landing_consent_revision=$2 WHERE id=$1",[legacyId!,policy.key])
 await db.query("INSERT INTO coupons(course_id,code,max_uses,uses,active) VALUES($1,'PROOF-FULL',5,0,true)",[legacyId!])
 const couponFields={...fields,email:'coupon@proof.invalid',scholarshipCode:'PROOF-FULL'}
 const couponInput={slug:'legacy-synthetic',revision:policy.key}
 const redeemed=await redeemFullDiscountCoupon(couponFields,new Headers(),db,undefined,undefined,couponInput)
 assert.equal(redeemed.ok,true,'reconciled intentRequired course accepts separate full discount while provider gate remains closed')
 assert.equal((await redeemFullDiscountCoupon(couponFields,new Headers(),db,undefined,undefined,couponInput)).ok,true,'coupon retry remains idempotent')
 assert.equal(Number((await db.query('SELECT uses FROM coupons WHERE course_id=$1',[legacyId!])).rows[0].uses),1)
 assert.equal((await db.query('SELECT wording FROM course_consents WHERE email=$1 LIMIT 1',[couponFields.email])).rows[0].wording,safetyWording)
 await db.query("UPDATE courses SET commerce_registration_mode='closed' WHERE id=$1",[legacyId!])
 assert.equal((await redeemFullDiscountCoupon({...couponFields,email:'closed@proof.invalid'},new Headers(),db,undefined,undefined,couponInput)).ok,false,'fresh closure blocks coupons too')
 process.env.OFFERING_CHECKOUT_CLOSED='true'
 assert.equal(resolveCourseOffering(changed,new Date(),{forceClosed:true}).state,'closed')
 assert.equal((await db.query('SELECT count(*)::int n FROM checkout_intents')).rows[0].n,1,'rollback retains evidence')
 console.log('PASS Phase4 offline zero-code Admin course, policy immutability, revision concurrency, projection parity, receipt boundaries, legacy cutover, duplicate/no-enrollment and rollback')
 console.log('QA fixture: /courses/synthetic-zero-code (closed; re-open fixture only in owned DB for screenshots)')
} finally {await payload.destroy()}
