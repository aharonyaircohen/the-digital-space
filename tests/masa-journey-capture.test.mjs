import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readdir,readFile,writeFile,open,link,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {publishJourneyCapture,captureJourneyEmails,journeyCaptures} from '../journey/capture.ts'

test('failed writes publish no final capture; retry and concurrent publication are once-only',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'masa-capture-write-')),key='a'.repeat(64)
 const io={link,unlink,open:async(...args)=>{const file=await open(...args);return {writeFile:async()=>{throw Error('synthetic disk failure')},close:()=>file.close()}}}
 await assert.rejects(publishJourneyCapture(dir,key,{text:'TEST'},io),/synthetic disk failure/)
 assert.deepEqual(await readdir(dir),[])
 const results=await Promise.all([publishJourneyCapture(dir,key,{text:'TEST'}),publishJourneyCapture(dir,key,{text:'TEST'})])
 assert.equal(results.filter(Boolean).length,1)
 assert.deepEqual(JSON.parse(await readFile(join(dir,key+'.json'),'utf8')),{text:'TEST'})
 assert.deepEqual(await readdir(dir),[key+'.json'])
})
test('capture locks before rendering date snapshot; payment identity survives reopening; malformed files isolated',async()=>{
 const saved={...process.env},dir=await mkdtemp(join(tmpdir(),'masa-capture-snapshot-'))
 try{
 Object.assign(process.env,{MASA_JOURNEY_ENABLED:'true',APP_ENV:'staging',EMAIL_SENDING_ENABLED:'false',EMAIL_TRANSPORT:'capture',EMAIL_PROVIDER:'log',EMAIL_CAPTURE_DIR:dir,SERVER_URL:'https://example.invalid'});delete process.env.BREVO_API_KEY
 let locked=false,revision=1
 const start=new Date('2027-03-01T08:00:00Z')
 const query=async sql=>{
  if(sql.includes('pg_advisory_xact_lock')){locked=true;return {rows:[]}}
  if(sql.includes('SELECT o.*')){assert.equal(locked,true,'date snapshot must follow readiness lock');return {rows:[{id:7,cohort_id:2,opening_revision:revision,title:'TEST',schedule_starts_at:start,schedule_time_zone:'Asia/Jerusalem'}]}}
  if(sql==='SELECT slug FROM courses WHERE id=$1')return {rows:[{slug:'masa-banishima'}]}
  if(sql.includes('AS "courseSlug"'))return {rows:[{courseSlug:'masa-banishima',cohortStartsAt:start,courseStartsAt:start,approvedStartsAt:start,approvedAt:new Date('2026-12-30T00:00:00Z'),approvedByActiveAdmin:true,invalidatedAt:null,checkedAt:new Date()}]}
  if(sql.includes('SELECT p.id,u.email,u.name AS full_name')){assert.match(sql,/cc.opening_revision=\$4/);return {rows:[{id:42,email:'invited@example.com'}]}}
  return {rows:[]}
 }
 const pool={connect:async()=>({query,release(){}})}
 assert.equal((await captureJourneyEmails(pool,8,'confirmation')).captured,1)
 revision=2;locked=false
 assert.equal((await captureJourneyEmails(pool,8,'confirmation')).captured,0)
 const records=await journeyCaptures();assert.equal(records.length,1);assert.match(records[0].text,/1 במרץ 2027/)
 await writeFile(join(dir,'masa-journey','b'.repeat(64)+'.json'),'{incomplete')
 assert.equal((await journeyCaptures()).length,1)
 await mkdir(join(dir,'masa-journey'),{recursive:true})
 }finally{for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved)}
})
