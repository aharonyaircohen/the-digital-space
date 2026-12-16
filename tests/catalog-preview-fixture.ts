import {proveJourneyCMS} from './journey-cms-db'
import {getPayload} from 'payload'
import config from '../payload.config'
import {seedSite} from '../site/seed'
import {readCatalogEntries} from '../site/catalog'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {up, down} from '../migrations/20261215_200000_course_catalog'
import {up as articleUp, down as articleDown} from '../migrations/20261215_210000_system_article'
if(new URL(process.env.DATABASE_URL || '').hostname!=='127.0.0.1' || process.env.APP_ENV!=='local' || process.env.CATALOG_PROOF_DISPOSABLE!=='kod-courses-owned-empty-db')throw new Error('Loopback proof only')
const payload=await getPayload({config})
try {
 const existing=await payload.db.pool.query('SELECT (SELECT count(*) FROM courses)+(SELECT count(*) FROM users)+(SELECT count(*) FROM enrollments) AS n')
 assert.equal(Number(existing.rows[0].n),0,'Proof requires empty owned disposable DB before any seed or down migration')
 // Migration reversal is tested only on this empty owned disposable database.
 await articleDown({db:payload.db.drizzle} as Parameters<typeof articleDown>[0])
 await articleUp({db:payload.db.drizzle} as Parameters<typeof articleUp>[0])
 await down({db:payload.db.drizzle} as Parameters<typeof down>[0])
 await up({db:payload.db.drizzle} as Parameters<typeof up>[0])
 for(let id=1;id<=4;id++)await payload.create({collection:'courses',data:{title:'Protected draft fixture '+id,state:'draft',format:'document'}})
 const snapshot=async()=>JSON.stringify((await payload.db.pool.query('SELECT id,to_jsonb(c) AS data FROM courses c WHERE id <= 4 ORDER BY id')).rows)
 const original=await snapshot()
 const admin=await payload.create({collection:'users',data:{email:'catalog-admin@example.invalid',password:process.env.PROOF_ADMIN_PASSWORD,role:'admin',disabled:false,testUser:true}})
 await proveJourneyCMS(payload,admin)
 await seedSite(payload,true)
 const seeded=JSON.stringify((await payload.find({collection:'courses',pagination:false})).docs)
 await seedSite(payload,true)
 assert.equal(JSON.stringify((await payload.find({collection:'courses',pagination:false})).docs),seeded)
 assert.equal(await snapshot(),original)
 const home=(await payload.find({collection:'site-pages',where:{path:{equals:'/'}}})).docs[0]
 const menu=(await payload.find({collection:'site-menus',where:{key:{equals:'primary'}}})).docs[0]
 await payload.update({collection:'site-pages',id:home.id,data:{sections:home.sections.map(section=>section.anchor==='explore'?{...section,primaryHref:null,primaryLabel:null}:section)}})
 await payload.update({collection:'site-menus',id:menu.id,data:{links:menu.links.filter(link=>link.href!=='/courses')}})
 await seedSite(payload,true)
 assert.equal((await payload.findByID({collection:'site-pages',id:home.id})).sections.find(section=>section.anchor==='explore')?.primaryHref,'/courses')
 assert.equal((await payload.findByID({collection:'site-menus',id:menu.id})).links.filter(link=>link.href==='/courses').length,1)
 await payload.update({collection:'site-pages',id:home.id,draft:true,data:{title:'Pending editorial draft',_status:'draft'}})
 await payload.update({collection:'site-menus',id:menu.id,draft:true,data:{title:'Pending menu draft',_status:'draft'}})
 await seedSite(payload,true)
 assert.equal((await payload.findByID({collection:'site-pages',id:home.id,draft:true})).title,'Pending editorial draft')
 assert.equal((await payload.findByID({collection:'site-pages',id:home.id,draft:false})).title,home.title)
 assert.equal((await payload.findByID({collection:'site-menus',id:menu.id,draft:true})).title,'Pending menu draft')
 const system=(await payload.find({collection:'site-systems',where:{slug:{equals:'manual-ro-vortex'}}})).docs[0]
 const article=system.article
 assert.ok(article)
 await payload.update({collection:'site-systems',id:system.id,data:{article:null}})
 await seedSite(payload,true)
 assert.equal((await payload.findByID({collection:'site-systems',id:system.id})).article,article)
 await payload.update({collection:'site-systems',id:system.id,data:{article:'Editor-owned body'}})
 await seedSite(payload,true)
 assert.equal((await payload.findByID({collection:'site-systems',id:system.id})).article,'Editor-owned body')
 await payload.update({collection:'site-systems',id:system.id,draft:true,data:{article:'Pending body',_status:'draft'}})
 await seedSite(payload,true)
 assert.equal((await payload.findByID({collection:'site-systems',id:system.id,draft:true})).article,'Pending body')
 assert.equal((await payload.findByID({collection:'site-systems',id:system.id,draft:false})).article,'Editor-owned body')
 await payload.update({collection:'site-systems',id:system.id,data:{article,_status:'published'}})
 await payload.create({collection:'users',data:{email:'catalog-learner@example.invalid',name:'Catalog fixture learner',phone:'0501234567',notes:'CATALOG_PRIVATE_NAV_SENTINEL',password:process.env.PROOF_ADMIN_PASSWORD,role:'learner',disabled:false,testUser:true}})
 const login=await payload.login({collection:'users',data:{email:'catalog-learner@example.invalid',password:process.env.PROOF_ADMIN_PASSWORD!}})
 if(process.env.CATALOG_PROOF_TOKEN)writeFileSync(process.env.CATALOG_PROOF_TOKEN,login.token!,{mode:0o600})
 assert.equal((await payload.findByID({collection:'courses',id:4})).state,'draft')
 assert.equal((await readCatalogEntries(payload)).length,2)
 assert.equal((await payload.count({collection:'lessons'})).totalDocs,0)
 const offering=(await payload.find({collection:'courses',where:{slug:{equals:'site-catalog-water'}}})).docs[0]
 await payload.update({collection:'courses',id:offering.id,data:{catalog:{display:'hidden'}}})
 assert.equal((await readCatalogEntries(payload)).length,1)
 await payload.update({collection:'courses',id:offering.id,data:{catalog:{display:'comingSoon'}}})
 assert.equal((await readCatalogEntries(payload)).length,2)
 await assert.rejects(payload.update({collection:'courses',id:offering.id,data:{state:'published'}}))
 assert.equal(await snapshot(),original)

 console.log('PASS catalog DB proof: reversible additive migration; idempotent seed preserves protected courses; independently displayed draft offerings only; course4 hidden draft')
} finally {await payload.destroy()}
