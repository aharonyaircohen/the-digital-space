import type {Lesson} from '../payload-types'
import {getPayload} from 'payload'
import config from '../payload.config'
import {seedSite, catalogMetadataSeed} from '../site/seed'
import {readCatalogEntries} from '../site/catalog'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {up, down} from '../migrations/20261215_200000_course_catalog'
if(new URL(process.env.DATABASE_URL || '').hostname!=='127.0.0.1' || process.env.APP_ENV!=='local' || process.env.CATALOG_PROOF_DISPOSABLE!=='kod-courses-owned-empty-db')throw new Error('Loopback proof only')
const payload=await getPayload({config})
try {
 const existing=await payload.db.pool.query('SELECT (SELECT count(*) FROM courses)+(SELECT count(*) FROM users)+(SELECT count(*) FROM enrollments) AS n')
 assert.equal(Number(existing.rows[0].n),0,'Proof requires empty owned disposable DB before any seed or down migration')
 const snapshot=async()=>JSON.stringify((await payload.db.pool.query('SELECT id,to_jsonb(c) AS data FROM courses c ORDER BY id')).rows)
 const original=await snapshot()
 await seedSite(payload,true)
 await seedSite(payload,true)
 assert.equal(await snapshot(),original)
 // Verify generated additive migration is executable and reversible on owned
 // loopback fixtures, before any Course data exists in this disposable database.
 await down({db:payload.db.drizzle} as Parameters<typeof down>[0])
 await up({db:payload.db.drizzle} as Parameters<typeof up>[0])
 await payload.create({collection:'users',data:{email:'catalog-admin@example.invalid',password:process.env.PROOF_ADMIN_PASSWORD,role:'admin',disabled:false,testUser:true}})
 await payload.create({collection:'users',data:{email:'catalog-learner@example.invalid',name:'Catalog fixture learner',phone:'0501234567',notes:'CATALOG_PRIVATE_NAV_SENTINEL',password:process.env.PROOF_ADMIN_PASSWORD,role:'learner',disabled:false,testUser:true}})
 const login=await payload.login({collection:'users',data:{email:'catalog-learner@example.invalid',password:process.env.PROOF_ADMIN_PASSWORD!}})
 if(process.env.CATALOG_PROOF_TOKEN)writeFileSync(process.env.CATALOG_PROOF_TOKEN,login.token!,{mode:0o600})
 const body: Lesson['body']={root:{type:'root',version:1,direction:null,format:'',indent:0,children:[{type:'paragraph',version:1,children:[{type:'text',version:1,text:'Owned local catalog fixture',detail:0,format:0,mode:'normal',style:''}],direction:null,format:'',indent:0}]}}
 for(const [index,catalog] of catalogMetadataSeed.entries()) {
  const course=await payload.create({collection:'courses',data:{title:catalog.title,slug:'catalog-proof-'+index,state:'draft',format:'document',catalog}})
  await payload.create({collection:'lessons',data:{title:'Owned local fixture',course:course.id,state:'published',position:100,body}})
  await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
 }
 await payload.create({collection:'courses',data:{title:'Unlisted fixture',state:'draft',format:'document'}})
 await payload.create({collection:'courses',data:{title:'Hidden draft four',state:'draft',format:'document',catalog:{...catalogMetadataSeed[0],href:'/hidden-draft'}}})
 assert.equal((await payload.findByID({collection:'courses',id:4})).state,'draft')
 assert.equal((await readCatalogEntries(payload)).length,2)
 console.log('PASS catalog DB proof: reversible additive migration; idempotent site seed writes no Course rows; published opted-in entries only; course4 hidden draft')
} finally {await payload.destroy()}
