'use strict';
const C=require('./common.cjs'),B=require('./browser.cjs'),R=require('./run.cjs');
async function hosted(){
 C.assert.equal(process.env.T135_HOSTED_APPROVED,'yes','separate hosted/payment/restore approval required');
 C.assert(process.env.T135_RUN_ID,'new private run ID required');C.assert.match(process.env.T135_DEPLOY_SHA||'',/^[a-f0-9]{40}$/,'pin reviewed deployed commit containing dispatch fix');
 // Never inherit a prior participant, ticket or payment guard. Retain prior run directories.
 C.assert(!C.fs.existsSync(C.ROOT+'/state.json'),'run ID already used; restore it, then choose a new run ID');
 process.env.T130_WAITLIST_REGISTRATION_APPROVED='yes';process.env.T130_SANDBOX_CLEANUP_APPROVED='yes';
 await C.lock(async()=>{
  await C.idle();await R.snapshot();
  const before=await C.client();
  // Required before any hosted mutation: deployed collection regression must pass.
  await before.call('/admin/api/conversion-dispatches?depth=0&limit=100&where[offering][equals]=1');
  const session=await B.open();
  // Force browser work into finally/restore before the old run's minute-38 limit.
  const watchdog=setTimeout(()=>session.browser.close().catch(()=>{}),35*60000);
  try{
   await B.register(session); // BEFORE dates/readiness, in this same context.
   await R.activate();const client=await C.client();
   await require('./prepare.cjs').prepare(client);
   await require('./phase2.cjs').phase2(client,session);
  }finally{
   clearTimeout(watchdog);try{await session.browser.close()}finally{await R.restore()}
  }
 });
}
if(process.argv[2]!=='--execute')console.log('DRY RUN: optional hosted runner; no network, CMS/env change, signup or payment.');
else hosted().catch(()=>{console.error('Hosted journey stopped. Inspect private state; run restore.sh with the same run ID/SHA. Never switch participant or retry payment.');process.exitCode=1;});
