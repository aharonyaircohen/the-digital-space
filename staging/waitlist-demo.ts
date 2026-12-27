/** Explicit staging-only demo writer. Never runs at boot or during migration. */
import {execFileSync} from 'node:child_process'
import {readFile,writeFile} from 'node:fs/promises'
import {getPayload} from 'payload'
import config from '../payload.config'
import {requireActivation} from '../waitlist/policy.ts'
import {saveConfiguration,setMode,settings,createCohort} from '../waitlist/postgres.ts'
import {waitlistCopy} from '../waitlist/copy.ts'

requireActivation()
const branch=execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim()
const url=new URL(process.env.DATABASE_URL||'')
if(process.env.APP_ENV!=='staging'||process.env.WAITLIST_ORIGIN!=='https://course-hub-private-preview.onrender.com'||process.env.EMAIL_SENDING_ENABLED!=='false'||!branch.startsWith('feat/course-waitlist')
  ||!/^dpg-[a-z0-9]+-[a-z0-9]+$/.test(url.hostname)||!process.env.WAITLIST_SEED_DATABASE||url.pathname.slice(1)!==process.env.WAITLIST_SEED_DATABASE)throw Error('Explicit private staging identity required')
const actor=Number(process.env.WAITLIST_SEED_ADMIN_ID),manifestPath=process.env.WAITLIST_SEED_MANIFEST
if(!Number.isSafeInteger(actor)||actor<1||actor===4||!manifestPath?.startsWith('/tmp/'))throw Error('Verified enabled Admin and dedicated manifest path required')
type Manifest={namespace:'issue31-waitlist-demo-v1';courses:{slug:string;id:number;policyRevision:number;configurationRevision:number}[]}
let manifest:Manifest={namespace:'issue31-waitlist-demo-v1',courses:[]}
try{manifest=JSON.parse(await readFile(manifestPath,'utf8'));if(manifest.namespace!=='issue31-waitlist-demo-v1')throw Error('Wrong fixture owner')}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error}
const payload=await getPayload({config}),db=payload.db.pool
try{
 const admin=await payload.findByID({collection:'users',id:actor,overrideAccess:true,depth:0})
 if(admin.role!=='admin'||admin.disabled)throw Error('Enabled Admin required')
 const demos=[
  {slug:'issue31-waitlist-demo-breath-v1',title:'מסע בנשימה',headline:waitlistCopy.headline,description:'תהליך חי של 7 ערבים בזום, עם עבודת נשימה פעילה, מעמיקה ואינטנסיבית.',price:'מחיר משוער: 520 ש"ח',cohortLabel:'המחזור הבא'},
  {slug:'issue31-waitlist-demo-water-v1',title:'מיני-קורס מים מרווים',headline:waitlistCopy.cta,description:'מיני-קורס מוקלט - שלב 3 - סינון מי שתייה.',price:'מחיר משוער: 147-247 ש"ח',cohortLabel:null},
 ]
 for(const demo of demos){
  const existing=manifest.courses.find(c=>c.slug===demo.slug)
  const found=await payload.find({collection:'courses',overrideAccess:true,depth:0,limit:1,where:{slug:{equals:demo.slug}}})
  if(found.docs.length&&!existing)throw Error('Unowned fixture slug; no adoption or overwrite')
  if(existing){
   if(!found.docs[0]||found.docs[0].id!==existing.id||[1,2,3,17530,17532].includes(existing.id))throw Error('Fixture identity mismatch')
   const current=await settings(db,existing.id)
   if(Number(current.policy.revision)!==existing.policyRevision||Number(current.configuration?.revision)!==existing.configurationRevision)throw Error('Fixture changed since seed; review required')
   continue // Idempotent reruns never overwrite Admin edits.
  }
  const course=await payload.create({collection:'courses',overrideAccess:false,user:admin,data:{title:demo.title,slug:demo.slug,description:'issue31-waitlist-demo-v1 synthetic fixture',state:'draft',format:'document',landing:{enabled:true,published:true,heroTitle:demo.title,lead:demo.description}}})
  if([1,2,3,17530,17532].includes(course.id))throw Error('Reserved course ID allocated; stop without mutation')
  // Journal immediately after creation so interrupted seeds are visible for review.
  const owned={slug:demo.slug,id:course.id,policyRevision:0,configurationRevision:0}
  manifest.courses.push(owned);await writeFile(manifestPath,JSON.stringify(manifest,null,2),{mode:0o600})
  const configuration=await saveConfiguration(db,course.id,actor,{headline:demo.headline,shortDescription:demo.description,estimatedPriceLabel:demo.price,confirmationMessage:waitlistCopy.confirmation,cohortLabel:demo.cohortLabel,wordingVersion:'issue31-v1',expectedRevision:0})
  owned.configurationRevision=configuration.revision
  if(demo.cohortLabel)await createCohort(db,course.id,actor,{key:'next',label:demo.cohortLabel})
  const policy=await setMode(db,course.id,actor,{mode:'waitlist',expectedRevision:0});owned.policyRevision=policy.revision
  await writeFile(manifestPath,JSON.stringify(manifest,null,2),{mode:0o600})
 }
 console.log('PASS staging demo fixtures configured; no contacts, emails, enrollments or checkout prices created')
}finally{await payload.destroy()}
