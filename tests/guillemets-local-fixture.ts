// Owned loopback DB only; never use this fixture on Staging or Prod.
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {homeSeed,waterSeed,catalogSeed,menuSeeds,catalogMetadataSeed} from '../site/seed'
import {buildSiteHome} from '../site/home'
import {chronicDehydrationSlug} from '../courses/chronic-dehydration-policy'
import {chronicDehydrationCopy} from '../site/chronic-dehydration-draft-copy'
import {migrateGuillemetsEmphasis} from '../deployment/migrate-guillemets-emphasis'
import {writeFileSync} from 'node:fs'
const database = new URL(process.env.DATABASE_URL!)
assert.equal(process.env.APP_ENV,'local');assert.equal(database.hostname,'127.0.0.1')
assert.equal(database.pathname,'/t102_fixture');assert.equal(database.port,'55492')
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const payload = await getPayload({config})
try {
 assert.equal((await payload.count({collection:'users'})).totalDocs,0,'fresh owned database required')
 await payload.db.pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),100); SELECT setval(pg_get_serial_sequence('users','id'),100)")
 for(const data of [homeSeed,buildSiteHome(homeSeed,catalogSeed),waterSeed,catalogSeed]) await payload.create({collection:'site-pages',data})
 for(const data of menuSeeds)await payload.create({collection:'site-menus',data})
 for(const[index,catalog]of catalogMetadataSeed.entries())await payload.create({collection:'courses',data:{title:catalog.title,slug:['site-catalog-masa','site-catalog-water'][index],state:'draft',format:'document',catalog}})
 const course=await payload.create({collection:'courses',data:{title:chronicDehydrationCopy['entry.title'],slug:chronicDehydrationSlug,state:'draft',format:'document'}})
 const lesson=await payload.create({collection:'lessons',data:{course:course.id,title:'Synthetic lesson',position:1,state:'published',body:{root:{type:'root',version:1,direction:'rtl',format:'',indent:0,children:[{type:'paragraph',version:1,direction:'rtl',format:'',indent:0,children:[{type:'text',version:1,text:'Synthetic '+String.fromCharCode(171)+'emphasis'+String.fromCharCode(187),format:0,detail:0,mode:'normal',style:''}]}]}}}})
 await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
 const logs: Record<string,unknown>[]=[]
 const dry=await migrateGuillemetsEmphasis(payload.db.pool,{apply:false,log:x=>logs.push(x)})
 const env={...process.env,GUILLEMETS_APPLY_CONFIRM:'tasks-102'}
 const first=await migrateGuillemetsEmphasis(payload.db.pool,{apply:true,env,log:x=>logs.push(x)})
 const second=await migrateGuillemetsEmphasis(payload.db.pool,{apply:true,env,log:x=>logs.push(x)})
 assert.equal(dry.documentsChanged,1);assert.equal(first.documentsChanged,1);assert.equal(second.documentsChanged,0)
 writeFileSync(process.env.GUILLEMETS_FIXTURE_REPORT!,JSON.stringify({courseId:course.id,lessonId:lesson.id,dry,first,second,logs},null,2))
 console.log('PASS owned seeded site and actual PostgreSQL migration dry-run/apply/apply: 1/1/0')
} finally {await payload.destroy()}
