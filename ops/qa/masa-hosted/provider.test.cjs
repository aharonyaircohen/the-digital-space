'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {uatHost,requestAllowed,driveProvider}=require('./provider.cjs');
test('provider boundary permits sandbox only and never arms production card hosts',()=>{
 const origin='https://app.example.invalid';
 for(const host of ['ppsuat.creditguard.co.il','testuat1.creditguard.co.il'])assert(uatHost(host));
 for(const host of ['secure.creditguard.co.il','ppsuat.creditguard.co.il.evil.test','uat.evil.test'])assert(!uatHost(host));
 for(const host of ['pay.grow.link','grow.link','secure.meshulam.co.il','secure.creditguard.co.il'])for(const armed of [false,true])assert.equal(requestAllowed('https://'+host,'GET',origin,armed),false);
 assert(requestAllowed('https://sandboxapi.grow.link/flow','POST',origin,false));
 assert.equal(requestAllowed('https://ppsuat.creditguard.co.il','POST',origin,false),false);
 assert(requestAllowed('https://ppsuat.creditguard.co.il','POST',origin,true));
 for(const url of ['https://outside.example.invalid','https://hook.eu1.make.com/webhook','http://127.0.0.1:8000/action','https://api.grow.link/production','http://sandbox.grow.link/form','https://sandbox.grow.link:8443/form','https://sandbox.grow.link.evil.test/form'])for(const armed of [false,true])assert.equal(requestAllowed(url,'GET',origin,armed),false,url);
 assert(requestAllowed('https://fonts.gstatic.com/font.woff2','GET',origin,false,'font'));
 assert.equal(requestAllowed('https://fonts.gstatic.com/action','GET',origin,false,'document'),false);
 assert.equal(requestAllowed('https://fonts.gstatic.com/action','POST',origin,true,'script'),false);
 assert.equal(requestAllowed('https://outside.example.invalid/track.gif','GET',origin,true,'image'),false);
});
function fixture({mismatch=false}={}){
 const actions=[],values={fullName:'Synthetic Sandbox',phone:'0500000000',email:mismatch?'other@example.com':'one@example.com'};
 const participant={name:'Synthetic Sandbox',phone:'0500000000',email:'one@example.com'};
 let stage='start',armed=false;
 const locator=selector=>({
  isVisible:async()=>stage==='start'?selector.includes('המשך'):stage==='payer'?selector.includes('fullName'):stage==='card'?selector==='#card-number':stage==='success'?selector==='#Gr0W8-confirm-btn':false,
  waitFor:async()=>{},inputValue:async()=>values[selector.match(/name="([^"]+)"/)?.[1]],isEditable:async()=>false,
  count:async()=>0,fill:async()=>actions.push(selector),selectOption:async()=>actions.push(selector),
  click:async()=>{actions.push(selector);if(selector==='המשך')stage='payer';else if(selector==='לתשלום מאובטח')stage='card';else if(selector==='#cg-submit-btn'){assert(armed);stage='success'}else if(selector==='#Gr0W8-confirm-btn')stage='welcome';},
 });
 const frame={url:()=>stage==='card'?'https://ppsuat.creditguard.co.il/form':'https://sandbox.grow.link/form',locator,getByRole:(_,options)=>locator(options.name)};
 const page={frames:()=>[frame],waitForTimeout:async()=>{},waitForURL:async()=>{}};
 return {page,participant,actions,options:{write:()=>{},shot:async()=>{},arm:()=>{assert.equal(armed,false);armed=true;}}};
}
test('unattended visible payer/card/confirmation sequence arms exactly once before charge',async()=>{
 const f=fixture();await driveProvider(f.page,f.participant,f.options);
 assert.deepEqual(f.actions,['המשך','לתשלום מאובטח','#card-number','#expYear','#expMonth','#personal-id','#cg-submit-btn','#Gr0W8-confirm-btn']);
});
test('mismatched immutable payer stops before card entry, no alternate participant',async()=>{
 const f=fixture({mismatch:true});await assert.rejects(()=>driveProvider(f.page,f.participant,f.options),/payer mismatch/);
 assert.deepEqual(f.actions,['המשך']);
});
