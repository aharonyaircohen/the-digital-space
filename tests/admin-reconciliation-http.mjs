import {setMode} from '../waitlist/postgres.ts'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import pg from 'pg'
const base=process.env.SERVER_URL
assert.equal(base,'http://127.0.0.1:8871');assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const database=new URL(process.env.DATABASE_URL)
assert.equal(database.hostname,'127.0.0.1');assert.equal(database.port,'55481');assert.equal(database.pathname,'/admin_reconcile')
const evidence=process.env.ADMIN_RECONCILIATION_EVIDENCE
const f=JSON.parse(await readFile(evidence+'/fixtures.json','utf8'))
const db=new pg.Pool({connectionString:process.env.DATABASE_URL})
const results=[]
const endpoint=id=>`${base}/admin/api/course-reconciliation/${id}`
async function login(email) {
 const response=await fetch(base+'/admin/api/users/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:base,'Sec-Fetch-Site':'same-origin'},body:JSON.stringify({email,password:f.password})})
 assert.equal(response.status,200,'fixture login')
 const cookie=response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
 assert.ok(cookie.includes('payload-token='))
 return cookie
}
async function request(label,{cookie,method='GET',id=f.courseId,body,headers={},status}) {
 const state=async()=>JSON.stringify((await db.query('SELECT c.id,c.commerce_revision,c.commerce_registration_mode,c.commerce_reconciled,p.mode,p.revision,(SELECT count(*) FROM waitlist_command_audit a WHERE a.course_id=c.id) audits FROM courses c LEFT JOIN course_registration_policies p ON p.course_id=c.id WHERE c.id=$1',[f.courseId])).rows)
 const before=status>=400?await state():null
 const response=await fetch(endpoint(id),{method,headers:{...(cookie?{Cookie:cookie}:{}),...(method==='POST'?{'Content-Type':'application/json',Origin:base,'Sec-Fetch-Site':'same-origin'}:{}),...headers},...(body!==undefined?{body:typeof body==='string'||Buffer.isBuffer(body)?body:JSON.stringify(body)}:{})})
 const value=await response.json()
 assert.equal(response.status,status,label+' '+JSON.stringify(value))
 assert.match(response.headers.get('cache-control')||'',/private.*no-store/)
 assert.equal(response.headers.get('x-content-type-options'),'nosniff')
 assert.doesNotMatch(JSON.stringify(value),/[\u0590-\u05ff]|SELECT |INSERT |stack|password|growPageUrl|effectiveConfig/)
 if(before!==null)assert.equal(await state(),before,label+' denied request changed domain state')
 results.push({label,status})
 return value
}
try {
 const admin=await login(f.admin),learner=await login(f.learner)
 for(const method of ['GET','POST']) {
  await request('anonymous '+method,{method,status:401,body:method==='POST'?{}:undefined})
  await request('learner '+method,{cookie:learner,method,status:403,body:method==='POST'?{}:undefined})
  await request('expired or invalid session '+method,{cookie:'payload-token=expired-synthetic-token',method,status:401,body:method==='POST'?{}:undefined})
 }
 for(const method of ['PUT','PATCH','DELETE'])await request('unsupported method '+method,{cookie:admin,method,status:405})
 const ownedOther=(await db.query('SELECT slug FROM courses WHERE id=$1',[f.otherId])).rows[0]
 assert.match(ownedOther.slug,/^issue31-sync-other-/)
 const ownedActor=(await db.query('SELECT id FROM users WHERE email=$1',[f.admin])).rows[0].id
 assert.ok(ownedActor>31000&&f.otherId>31000)
 const priorPolicy=(await db.query('SELECT revision FROM course_registration_policies WHERE course_id=$1',[f.otherId])).rows[0]
 await setMode(db,f.otherId,ownedActor,{mode:'closed',expectedRevision:Number(priorPolicy?.revision??0)})
 const other=await request('admin pending status',{cookie:admin,id:f.otherId,status:200})
 const otherSlug=(await db.query('SELECT slug FROM courses WHERE id=$1',[f.otherId])).rows[0].slug
 const concurrent=await Promise.all([1,2].map(n=>request('admin concurrent sync '+n,{cookie:admin,id:f.otherId,method:'POST',body:{slug:otherSlug,expectedVersion:other.version},status:200})))
 assert.deepEqual(concurrent.map(r=>r.changed).sort(),[false,true])
 const initial=await request('admin status',{cookie:admin,status:200})
 const input={slug:f.slug,expectedVersion:initial.version}
 assert.equal((await request('admin idempotent sync',{cookie:admin,method:'POST',body:input,status:200})).changed,false)
 assert.equal((await request('admin repeat sync',{cookie:admin,method:'POST',body:input,status:200})).changed,false)
 for(const id of ['0','01','-1','1e2','1.0','2147483648'])await request('invalid ID '+id,{cookie:admin,id,status:400})
 for(const body of [{...input,role:'admin'},{slug:'123',expectedVersion:initial.version},{...input,expectedVersion:'bad'},'{bad',`{"slug":"${f.slug}","slug":"${f.slug}","expectedVersion":"${initial.version}"}`,Buffer.from([0xff])])await request('invalid input',{cookie:admin,method:'POST',body,status:422})
 await request('unsupported type',{cookie:admin,method:'POST',body:'{}',headers:{'Content-Type':'text/plain'},status:415})
 await request('body limit',{cookie:admin,method:'POST',body:'x'.repeat(8193),status:413})
 await request('not found',{cookie:admin,id:'2147483647',status:404})
 await request('identity mismatch',{cookie:admin,method:'POST',body:{...input,slug:'another-course'},status:409})
 await request('missing configuration',{cookie:admin,id:f.blockedId,method:'POST',body:input,status:409})
 for(const [label,headers]of [['missing Origin',{Origin:''}],['null Origin',{Origin:'null'}],['foreign Origin',{Origin:'https://example.invalid'}],['wrong Fetch Metadata',{'Sec-Fetch-Site':'cross-site'}],['missing Fetch Metadata',{'Sec-Fetch-Site':''}]])await request(label,{cookie:admin,method:'POST',body:input,headers,status:403})
 // A previously valid disabled session is independently refused, without mutation.
 const disabledId=(await db.query('SELECT id FROM users WHERE email=$1',[f.disabled])).rows[0].id
 await db.query('UPDATE users SET disabled=false WHERE id=$1',[disabledId])
 const disabledCookie=await login(f.disabled)
 await db.query('UPDATE users SET disabled=true WHERE id=$1',[disabledId])
 for(const method of ['GET','POST'])await request('disabled '+method,{cookie:disabledCookie,method,body:method==='POST'?input:undefined,status:403})
 // A real domain lock failure returns a sanitized 503 after session authentication.
 const held=await db.connect()
 try {
  await held.query('BEGIN')
  await held.query('SELECT id FROM courses WHERE id=$1 FOR UPDATE',[f.courseId])
  await request('bounded lock unavailable',{cookie:admin,method:'POST',body:input,status:503})
 } finally {await held.query('ROLLBACK');held.release()}
 // Throttling is checked against the real existing store (a one-minute Admin bucket).
 // Populate this and the adjacent minute so a clock boundary cannot bypass the fixture.
 const bucket=Math.floor(Date.now()/60000)
 for(const current of [bucket,bucket+1]) {
  await db.query(`INSERT INTO waitlist_rate_buckets(id,count,expires_at)
   SELECT DISTINCT regexp_replace(id, ':[0-9]+$', ':' || $1::text),60,to_timestamp(($1::bigint+2)*60)
   FROM waitlist_rate_buckets WHERE id LIKE 'admin:%' AND id NOT LIKE 'admin:global:%'
   ON CONFLICT(id) DO UPDATE SET count=60`,[current])
 }
 const throttled=await fetch(endpoint(f.courseId),{headers:{Cookie:admin}})
 assert.equal(throttled.status,429);assert.equal(throttled.headers.get('retry-after'),'60')
 await db.query("UPDATE waitlist_rate_buckets SET count=0 WHERE id LIKE 'admin:%'")
 results.push({label:'rate limit',status:429})
 // Native CMS requests accept multilingual data through the real authenticated route.
 const cmsURL=base+'/admin/api/courses/'+f.courseId
 const edited={title:'תוכן בדיקה מעודכן',description:'תיאור בדיקה מעודכן'}
 const update=await fetch(cmsURL,{method:'PATCH',headers:{Cookie:admin,'Content-Type':'application/json',Origin:base,'Sec-Fetch-Site':'same-origin'},body:JSON.stringify(edited)})
 assert.equal(update.status,200)
 const saved=(await update.json()).doc
 assert.equal(saved.title,edited.title);assert.equal(saved.description,edited.description)
 const visible=await fetch(cmsURL,{headers:{Cookie:admin}})
 assert.equal(visible.status,200)
 const record=await visible.json()
 assert.equal(record.title,edited.title);assert.equal(record.description,edited.description)
 results.push({label:'multilingual native CMS edit and read',status:200})
 await writeFile(evidence+'/http-results.json',JSON.stringify(results,null,2))
 console.log('PASS real Payload HTTP security: '+results.length+' checks')
} finally {await db.end()}
