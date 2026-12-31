'use strict';
const C=require('./common.cjs'),B=require('./browser.cjs'),{driveProvider,requestAllowed}=require('./provider.cjs');
async function phase2(c,{ctx,page}){
 const p=C.read('participant.json');C.assert.equal(p.status,'waitlist-confirmed');
 C.assert(!C.fs.existsSync(C.ROOT+'/phase2-start.json'),'no ticket/session fallback; restore then use a new run');
 C.write('phase2-start.json',{email:p.email,at:new Date().toISOString()},true);
 const ticket=await c.call('/admin/api/masa-journey','POST',{action:'account',email:p.email});C.write('signup-ticket.json',ticket,true);
 let consentPosts=0,paymentArmed=false;
 await ctx.unroute('**/*');
 await ctx.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===C.ORIGIN&&req.method()==='POST'&&url.pathname.endsWith('/consent/submit')){
   consentPosts++;if(consentPosts>1)return route.abort();
  }
  return requestAllowed(req.url(),req.method(),C.ORIGIN,paymentArmed,req.resourceType())?route.continue():route.abort();
 });
 await page.goto(C.ORIGIN+ticket.login,{waitUntil:'domcontentloaded',timeout:90000});
 await page.waitForURL(u=>u.pathname==='/courses/masa-banishima/consent',{timeout:90000});
 await page.locator('input[name=consentRevision]').waitFor({state:'attached',timeout:60000});
 await page.locator('input[name=firstName]').waitFor({state:'visible'});
 const me=(await (await ctx.request.get(C.ORIGIN+'/admin/api/users/me')).json()).user;
 C.assert(me&&me.role==='learner'&&!me.canPreviewDrafts&&me.email===p.email&&me._strategy==='google-learner-session','fresh invited Google session required');
 C.write('learner.json',me);await ctx.storageState({path:C.ROOT+'/browser-storage.json'});C.fs.chmodSync(C.ROOT+'/browser-storage.json',0o600);
 await page.locator('input[name=firstName]').fill('Synthetic');await page.locator('input[name=lastName]').fill('Sandbox');
 await page.locator('input[name=email]').fill(p.email);await page.locator('input[name=phone]').fill('');await page.locator('input[name=safety]').check();
 C.assert(await page.locator('input[name=phone]').evaluate(e=>e.required));
 await page.locator('button[type=submit]').click();await page.waitForTimeout(500);
 C.assert.equal(consentPosts,0);C.assert.equal(await page.locator('input[name=phone]').evaluate(e=>e.checkValidity()),false);
 C.write('empty-phone.json',{rejectedClientSide:true,consentPosts,paymentLinksCreated:0});await B.shot(page,'05-empty-phone');
 await page.locator('input[name=phone]').fill(p.phone);C.write('consent-attempt.json',{at:new Date().toISOString()},true);
 await page.locator('button[type=submit]').click();await page.waitForURL(u=>u.hostname==='sandbox.grow.link',{timeout:90000});C.assert.equal(consentPosts,1);
 C.write('sandbox-payment-url.txt',page.url());
 await driveProvider(page,p,{write:C.write,shot:B.shot,arm:host=>{C.write('payment-attempt.json',{host,at:new Date().toISOString()},true);paymentArmed=true;}});
 C.assert.equal(new URL(page.url()).origin,C.ORIGIN);
 const deadline=Date.now()+180000;
 while(!await page.locator('a[href="/learn/8"]').count()&&Date.now()<deadline){await page.waitForTimeout(3000);await page.reload({waitUntil:'domcontentloaded'});}
 await page.locator('a[href="/learn/8"]').first().waitFor({state:'visible'});await B.shot(page,'07-welcome-paid');
 const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/learn/8'&&r.request().isNavigationRequest());
 await page.locator('a[href="/learn/8"]').first().click();C.assert.equal((await response).status(),200);
 await page.waitForURL(u=>u.pathname==='/learn/8');await page.locator('#course-heading-8,main h1').first().waitFor();await B.shot(page,'08-course-access');
 const learner=await c.call('/admin/api/users/'+me.id+'?depth=0');C.assert.equal(learner.canPreviewDrafts,false);
 await c.call('/admin/api/masa-journey','POST',{action:'capture'});const captures=await c.call('/admin/api/masa-journey');
 const email=captures.captures.find(e=>e.kind==='confirmation'&&e.to===p.email);C.assert(email,'confirmation email missing');
 C.write('confirmation-email.txt',email.text);C.write('confirmation-email.html',email.html);
 const view=await ctx.newPage();await view.setContent(email.html);await B.shot(view,'09-confirmation-email');await view.close();
 const payments=await c.call('/admin/api/payments?depth=0&where[user][equals]='+me.id+'&where[course][equals]=8');
 C.assert.equal(payments.totalDocs,1);const payment=payments.docs[0];C.assert.equal(payment.outcome,'enrolled');C.assert.equal(payment.approvalOutcome,'approved');C.assert.equal(payment.evaluatedPriceMinor,36000);
 const enrollments=await c.call('/admin/api/enrollments?depth=0&where[user][equals]='+me.id+'&where[course][equals]=8&where[revokedAt][exists]=false');C.assert.equal(enrollments.totalDocs,1);
 const entry=await c.call('/admin/api/course-waitlist-entries?depth=0&where[emailNormalized][equals]='+encodeURIComponent(p.email));C.assert.equal(entry.totalDocs,1);C.assert.equal(entry.docs[0].status,'converted');
 C.write('payment-evidence.json',{payment,enrollment:enrollments.docs[0],entry:entry.docs[0]});
 C.write('phase2-success.json',{sameBrowser:true,sameParticipant:true,consentPosts,confirmationClicked:true,courseHttp:200,canPreviewDrafts:false});
}
module.exports={phase2};
if(require.main===module)console.log('DRY RUN: use hosted.cjs with a new run ID and separate approval. No network or payment.');
