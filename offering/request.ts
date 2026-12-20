import {createHmac, timingSafeEqual, randomBytes} from 'node:crypto'
/** Bound to route and time; issued only by the server, no browser commercial claims. */
export function csrfToken(slug:string, secret:string, now=Date.now()) {
 const payload=Buffer.from(JSON.stringify({slug,at:now,nonce:randomBytes(16).toString('hex')})).toString('base64url')
 return payload+'.'+createHmac('sha256',secret).update(payload).digest('hex')
}
export function validCsrf(token:unknown, slug:string,secret:string,now=Date.now()) {
 if (typeof token!=='string'||token.length>1024||secret.length<32) return false
 const [payload,mac,...rest]=token.split('.')
 if (!payload || !/^[a-f0-9]{64}$/.test(mac??'') || rest.length) return false
 const expected=createHmac('sha256',secret).update(payload).digest()
 if (!timingSafeEqual(expected,Buffer.from(mac,'hex'))) return false
 try {const p=JSON.parse(Buffer.from(payload,'base64url').toString());return p.slug===slug && Number.isSafeInteger(p.at) && now>=p.at && now-p.at<30*60*1000} catch {return false}
}
export function sameOrigin(request:Request, trustedOrigin:string) {
 try {return new URL(trustedOrigin).origin === request.headers.get('origin') && request.headers.get('sec-fetch-site')!=='cross-site'} catch {return false}
}
export function boundedConsentForm(form:FormData) {
 const fields=new Set(['safety','marketing','firstName','lastName','email','phone','consentRevision','csrf','scholarshipCode'])
 for (const [k,v] of form) if (!fields.has(k)||form.getAll(k).length!==1||typeof v!=='string'||v.length>(k==='csrf'?1024:254)||/[\u0000-\u001f\u007f]/.test(v)) return false
 return true
}
