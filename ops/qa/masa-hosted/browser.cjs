 'use strict';
const C=require('./common.cjs');
const gate=require('/srv/ops/qa/staging-gate-auth.cjs');
let chromium;const browserEngine=()=>chromium??=require('/srv/ops/qa/node_modules/playwright').chromium;
let gateHeaders;
async function sessionHeaders(){if(!gateHeaders)gateHeaders=C.fs.existsSync(C.ROOT+'/gate-session.json')?new Headers(C.read('gate-session.json')):await gate.createGateClient(fetch,C.secret('/srv/ops/secrets/portal-staging-gate.env'))();return gateHeaders}
const SHOTS=process.env.T135_SHOTS||C.ROOT+'/shots';
function allowedRead(url,method,origin=C.ORIGIN){return method==='GET'&&new URL(url).origin===origin}
function captureState(name,status,path,expected,hasContent){
 if(name.startsWith('08-')&&([401,403,404].includes(status)||path==='/login'||path==='/login/test'))return 'access-denied';
 C.assert.equal(status,200,'capture-http-failed');C.assert.equal(path,expected,'capture-route-mismatch');C.assert(hasContent,'capture-content-missing');
 return name.startsWith('07-')?'informational-only':'view-visible';
}

async function open(token){
 const headers=await sessionHeaders();
 const browser=await browserEngine().launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions());
 const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 const cookie=headers.get('cookie');
 await ctx.addCookies([{name:gate.SESSION,value:cookie.slice(cookie.indexOf('=')+1),url:C.ORIGIN,httpOnly:true,secure:true,sameSite:'Lax'},...(token?[{name:'payload-token',value:token,url:C.ORIGIN,httpOnly:true,secure:true,sameSite:'Lax'}]:[])]);
 await ctx.routeWebSocket('**/*',s=>s.close());
 const page=await ctx.newPage();return {browser,ctx,page};
}
async function shot(page,name){
 try{
 C.fs.mkdirSync(SHOTS,{recursive:true});

 // Admin navigation/account controls may contain the operator identity. Never capture them.
 await page.screenshot({path:SHOTS+'/'+name+'.png',fullPage:false,mask:[page.locator('input[type=password]'),page.locator('input[type=email],input[type=password],input[name*=token],input[name*=secret],input[name*=growPage],input[type=tel]'),page.locator('textarea'),page.locator('.nav'),page.locator('.app-header'),page.locator('[class*=account]'),page.locator('[data-conversion-workspace] .conversion-results')]});
 }catch{C.write('screenshot-warning.json',{name,failed:true})}
}
async function capture(name,path,token,headers){
 if(headers)gateHeaders=headers;
 C.assert(path.startsWith('/')&&!path.startsWith('//'));
 const {browser,ctx,page}=await open(token);
 try{
 await ctx.route('**/*',r=>allowedRead(r.request().url(),r.request().method())?r.continue():r.abort());
 const response=await page.goto(C.ORIGIN+path,{waitUntil:'networkidle',timeout:90000});
 if(name.startsWith('03-')){await page.locator('form').waitFor({timeout:30000});const tab=page.getByRole('tab',{name:'Schedule',exact:true});if(await tab.count())await tab.click();const field=page.locator('#field-schedule__startsAt');if(await field.count())await field.scrollIntoViewIfNeeded()}
 if(name.startsWith('04-'))await page.locator('[data-conversion-workspace]').waitFor({timeout:30000});
 const finalPath=new URL(page.url()).pathname;
 const hasContent=name.startsWith('07-')?await page.locator('h1').filter({hasText:'ההרשמה הושלמה'}).count()>0:name.startsWith('08-')?await page.locator('#course-heading-8, main h1').count()>0:name.startsWith('05-')?await page.locator('form input[name=consentRevision]').count()>0:await page.locator('form, [data-conversion-workspace]').count()>0;
 const viewState=captureState(name,response.status(),finalPath,new URL(path,C.ORIGIN).pathname,hasContent);
 await shot(page,name);
 const evidence={name,viewState,status:response.status(),path:finalPath,viewport:{width:390,height:844}};
 C.fs.writeFileSync(SHOTS+'/'+name+'.json',JSON.stringify(evidence,null,2));return evidence;
 }finally{await browser.close()}
}
async function register(session){
 C.assert.equal(process.env.T130_WAITLIST_REGISTRATION_APPROVED,'yes');
 C.assert(!C.fs.existsSync(C.ROOT+'/participant.json'),'participant-already-attempted');
 const e=await C.env();C.safety(e);C.assert.deepEqual(e,C.read('snapshot.json').env);
 const admin=await C.client();gateHeaders=admin.headers;const before=await C.course(admin),settings=await C.settings(admin);
 C.assert.equal(settings.policy.mode,'waitlist');C.assert.equal(before.commerce.registrationMode,'interest');
 const participant={email:'t135-'+C.crypto.randomBytes(16).toString('hex')+'@example.com',password:C.crypto.randomBytes(32).toString('base64url'),phone:'0500000000',name:'Synthetic Sandbox',startedAt:new Date().toISOString(),credentialsMode:'reserved-password-no-learner-account-yet',status:'prepared'};
 C.write('participant.json',participant,true);
 const {browser,ctx,page}=session||await open();let submits=0;
 try{
 await ctx.route('**/*',r=>{
 const req=r.request(),u=new URL(req.url());if(u.origin!==C.ORIGIN)return r.abort();
 if(req.method()==='GET')return r.continue();
 if(req.method()==='POST'&&u.pathname==='/courses/masa-banishima/waitlist/submit'&&submits===0){
 const b=new URLSearchParams(req.postData());if(b.get('email')===participant.email&&b.get('fullName')===participant.name){submits++;participant.status='submission-attempted';C.write('participant.json',participant);return r.continue()}}
 return r.abort();});
 const r=await page.goto(C.ORIGIN+'/courses/masa-banishima/waitlist',{waitUntil:'networkidle',timeout:90000});C.assert.equal(r.status(),200);
 await page.locator('form.waitlist-form').waitFor();C.assert.equal(await page.locator('form input[type=tel],form input[name=phone]').count(),0,'prereg-phone-field');await shot(page,'01-pre-registration');
 await page.locator('input[name=fullName]').fill(participant.name);await page.locator('input[name=email]').fill(participant.email);
 const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/courses/masa-banishima/waitlist/submit');
 await page.locator('form.waitlist-form button[type=submit]').click();const submitted=await response;C.assert.equal(submitted.status(),200);
 await page.locator('.waitlist-confirmation').waitFor();await shot(page,'02-registration-no-payment');
 participant.status='waitlist-confirmed';participant.registeredAt=new Date().toISOString();C.write('participant.json',participant);
 C.assert.equal(submits,1);C.assert.deepEqual(await C.settings(admin),settings);C.assert.deepEqual(C.editable(await C.course(admin)),C.editable(before));C.assert.deepEqual(await C.env(),e);
 C.fs.writeFileSync(SHOTS+'/registration.json',JSON.stringify({submitted:1,http:200,confirmationVisible:true,mode:'waitlist',cmsUnchanged:true,envUnchanged:true,learnerAccountCreated:false},null,2));
 console.log('PASS one synthetic waitlist participant; identity reserved privately; CMS/env unchanged.');
 }finally{if(!session)await browser.close()}
}

async function captureAdmin(existingClient){
 const c=existingClient||await C.client();gateHeaders=c.headers;const creds=C.secret('/srv/ops/secrets/portal-staging-admin-qa.env');
 const login=await c.call('/admin/api/users/login','POST',{email:creds.STAGING_ADMIN_QA_EMAIL,password:creds.STAGING_ADMIN_QA_PASSWORD});
 return [await capture('03-date-payment-admin','/admin/collections/courses/8',login.token),await capture('04-conversion-preview','/admin/waitlist-conversion?course=8',login.token)];
}
async function capturePayment(url){
 const u=new URL(url);C.assert.equal(u.protocol,'https:');C.assert.equal(u.hostname,'sandbox.grow.link');C.assert(!u.username&&!u.password&&!u.port);
 // No provider navigation unless separately authorized for this future phase.
 C.assert.equal(process.env.T130_PHASE2_APPROVED,'yes');
 const {browser,ctx,page}=await open();
 try{
 await ctx.route('**/*',r=>allowedRead(r.request().url(),r.request().method(),u.origin)?r.continue():r.abort());
 const response=await page.goto(u.href,{waitUntil:'networkidle',timeout:90000});
 C.assert.equal(response.status(),200,'provider-capture-http-failed');C.assert.equal(new URL(page.url()).origin,u.origin,'provider-capture-origin-mismatch');
 await shot(page,'05-personal-payment-link');
 C.fs.writeFileSync(SHOTS+'/05-personal-payment-link.json',JSON.stringify({status:response.status(),host:u.hostname,paymentSubmitted:false}));
 }finally{await browser.close()}
}
async function captureLearner(token,headers){C.assert(token,'learner-token-required');if(headers)gateHeaders=headers;return [await capture('07-site-confirmation','/courses/masa-banishima/welcome',token),await capture('08-course-access','/learn/8',token)]}
module.exports={allowedRead,captureState,open,shot,capture,register,captureAdmin,capturePayment,captureLearner,SHOTS};
if(require.main===module){if(process.argv[2]!=='--execute')console.log('DRY-RUN registration: no network or writes.');else C.lock(register).catch(()=>{console.error('Registration stopped; inspect private participant state before retry.');process.exitCode=1})}
