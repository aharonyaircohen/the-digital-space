'use strict';
const assert=require('node:assert/strict');
const growHost='sandbox.grow.link';
const uatHost=host=>/^[a-z0-9-]*uat[a-z0-9-]*\.creditguard\.co\.il$/.test(host);
const productionHost=host=>['grow.link','pay.grow.link','secure.meshulam.co.il','meshulam.co.il'].includes(host)||(host.endsWith('.creditguard.co.il')&&!uatHost(host));
const sandboxHosts=new Set(['sandbox.grow.link','sandboxapi.grow.link','dev.meshulam.co.il','cdndev.meshulam.co.il','sandbox.meshulam.co.il']);
const resourceHosts=new Set(['fonts.googleapis.com','fonts.gstatic.com','cdnjs.cloudflare.com','cdn.jsdelivr.net','code.jquery.com','www.gstatic.com']);
const passiveTypes=new Set(['script','stylesheet','image','font']);
function requestAllowed(url,method,origin,armed,resourceType='document'){
 const u=new URL(url);
 if(productionHost(u.hostname))return false;
 if(u.origin===origin)return true;
 if(u.protocol!=='https:'||u.port||u.username||u.password)return false;
 if(sandboxHosts.has(u.hostname))return ['GET','HEAD','POST'].includes(method);
 if(uatHost(u.hostname))return ['GET','HEAD'].includes(method)||(method==='POST'&&armed);
 // Explicit passive CDN resources only; never arbitrary GET webhooks/navigation.
 return method==='GET'&&passiveTypes.has(resourceType)&&resourceHosts.has(u.hostname);
}

async function frameWith(page,host,selector,timeout=90000){
 const end=Date.now()+timeout;
 while(Date.now()<end){
  for(const frame of page.frames())if(host(new URL(frame.url()).hostname)&&await frame.locator(selector).isVisible().catch(()=>false))return frame;
  await page.waitForTimeout(200);
 }
 throw Error('Expected sandbox form did not render');
}
async function driveProvider(page,participant,{write,shot,arm}){
 const grow=await frameWith(page,h=>h===growHost,'button:has-text("המשך")');
 await grow.getByRole('button',{name:'המשך',exact:true}).click();
 const payer=await frameWith(page,h=>h===growHost,'input[name=fullName]:visible');
 const expected={fullName:participant.name,phone:participant.phone,email:participant.email},fields=[];
 for(const [name,value] of Object.entries(expected)){
  const field=payer.locator(`input[name="${name}"]:visible`);
  await field.waitFor({state:'visible'});
  const actual=await field.inputValue(),editable=await field.isEditable();
  fields.push({name,value:actual,editable,state:actual===value?'prefilled-matches':actual?'prefilled-differs':'empty'});
 }
 write('payer-before-data.json',fields);await shot(page,'06d-loaded-payer-before-data');
 for(const field of fields){
  const locator=payer.locator(`input[name="${field.name}"]:visible`);
  if(field.state==='empty'&&field.editable)await locator.fill(expected[field.name]);
  else assert.equal(field.state,'prefilled-matches','payer mismatch; never use another participant');
 }
 await payer.getByRole('button',{name:'לתשלום מאובטח',exact:true}).click();
 const card=await frameWith(page,uatHost,'#card-number');
 assert(uatHost(new URL(card.url()).hostname),'card entry must be on CreditGuard UAT');
 await shot(page,'06e-card-before-data');
 // Grow public sandbox card only. No wallets, real card or operator command channel.
 await card.locator('#card-number').fill('4580458045804580');
 const year=String(new Date().getUTCFullYear()+2);
 await card.locator('#expYear').selectOption(year);await card.locator('#expMonth').selectOption('12');
 await card.locator('#personal-id').fill('000000018');
 const cvv=card.locator('input[name=cvv]:visible,input[name=cvv2]:visible,#cvv:visible');
 if(await cvv.count())await cvv.first().fill('123');
 arm(new URL(card.url()).hostname); // Exclusive durable guard is written BEFORE the click.
 await card.locator('#cg-submit-btn').click();
 await shot(page,'06f-payment-result');
 const success=await frameWith(page,h=>h===growHost,'#Gr0W8-confirm-btn',180000);
 // Grow returns to successUrl only after the payer clicks אישור.
 // Do not wait on the obsolete frame after this navigation.
 await Promise.all([
  page.waitForURL(u=>u.pathname==='/courses/masa-banishima/welcome',{timeout:90000}),
  success.locator('#Gr0W8-confirm-btn').click(),
 ]);
}
module.exports={uatHost,productionHost,requestAllowed,driveProvider};
