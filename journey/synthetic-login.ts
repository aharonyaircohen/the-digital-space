import {createHash} from 'node:crypto'
import type {Payload} from 'payload'
import {store} from '../auth/google-store.ts'
import {googleSessionCookie,isOpaque,sessionLifetime} from '../auth/google-tokens.ts'
import {invitedMasaIdentity} from './invitation.ts'
import {journeyCaptureDirectory,syntheticEmail} from './capture.ts'
import {masaConsentPath} from './policy.ts'
/** Admin issues a short-lived, single-use capability to an example.com invitee.
 * Account creation and session use the same locked Google identity resolver. */
export async function syntheticMasaLogin(payload:Payload,request:Request){
 const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}
 if(!journeyCaptureDirectory())return new Response(null,{status:404,headers})
 const ticket=new URL(request.url).searchParams.get('ticket')
 if(!isOpaque(ticket))return new Response(null,{status:403,headers})
 const identityStore=store(payload),attempt=await identityStore.consumeAttempt(ticket,ticket)
 if(!attempt||!syntheticEmail(attempt.next)||!await invitedMasaIdentity(payload.db.pool,{email:attempt.next,email_verified:true},masaConsentPath))return new Response(null,{status:403,headers})
 const sub='t135-synthetic-'+createHash('sha256').update(attempt.next).digest('hex')
 const result=await identityStore.signIn({sub,email:attempt.next,email_verified:true},null,masaConsentPath)
 if(!('id'in result))return new Response(null,{status:403,headers})
 await payload.db.pool.query("UPDATE users SET test_user=true WHERE id=$1 AND role='learner' AND NOT disabled AND google_subject=$2 AND email=$3",[result.id,sub,attempt.next])
 return new Response(null,{status:303,headers:{...headers,Location:masaConsentPath,'Set-Cookie':`${googleSessionCookie}=${result.session}; Path=/; Max-Age=${sessionLifetime}; HttpOnly; Secure; SameSite=Lax`}})
}
