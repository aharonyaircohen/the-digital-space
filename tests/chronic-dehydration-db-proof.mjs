import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {loadPlan} from '../staging/chronic-dehydration-full-import.mjs'
import {importFullCourse} from '../staging/chronic-dehydration-full-plan.mjs'
import {textBody} from '../staging/chronic-dehydration-plan.mjs'
assert.equal(process.env.COURSE_PROOF_ACK, 'owned-empty-loopback-database')
const url = new URL(process.env.COURSE_PROOF_BASE)
assert.equal(url.hostname, '127.0.0.1'); assert.equal(url.protocol, 'http:')
assert.equal(url.href, url.origin + '/')
const base = url.origin
const output = process.env.COURSE_PROOF_OUTPUT
assert(output && path.isAbsolute(output))
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
assert(path.relative(repo, output).startsWith('..'), 'OUTPUT_MUST_BE_OUTSIDE_REPO')
const artifact = name => path.join(output, name)
let token
const writes=[]
async function request(path,method='GET',data){
 const r=await fetch(base+'/admin/api/'+path,{method,headers:{'Content-Type':'application/json',Connection:'close',...(token?{Authorization:'JWT '+token}:{})},redirect:'error',signal:AbortSignal.timeout(60000),...(data?{body:JSON.stringify(data)}:{})})
 const body=await r.json();if(!r.ok)throw Error(`HTTP_${r.status}_${path}`)
 if(method!=='GET')writes.push({path,method})
 return body.doc??body
}
const password=randomBytes(24).toString('hex')
const admin=await request('users/first-register','POST',{email:'admin@proof.invalid',password,role:'admin'})
token=admin.token
assert(token)
const plan=loadPlan()
for(let i=1;i<=3;i++)assert.equal((await request('courses','POST',{title:`Disposable fixture ${i}`,state:'draft',format:'document'})).id,i)
assert.equal((await request('courses','POST',{...plan.course,format:'document'})).id,4)
for(let i=1;i<=9;i++)assert.equal((await request('lessons','POST',{course:1,title:`Disposable lesson ${i}`,position:i,state:'draft',body:textBody('Owned fixture')})).id,i)
assert.equal((await request('lessons','POST',{course:4,title:'מהי התייבשות כרונית',state:'draft',position:10,body:plan.legacy.body})).id,10)
const api={get:p=>request(p),post:(p,d)=>request(p,'POST',d),patch:(p,d)=>request(p,'PATCH',d)}
writes.length=0
const apply=await importFullCourse(api,plan)
assert.equal(apply.lessonCount,10)
assert.equal((await importFullCourse(api,plan,{verifyOnly:true})).writes,0)
assert.equal((await importFullCourse(api,plan)).writes,0)
const publish=await importFullCourse(api,plan,{publish:true})
assert.equal(publish.state,'published')
assert.equal((await importFullCourse(api,plan,{publish:true})).writes,0)
const lessons=await request('lessons?where[course][equals]=4&depth=0&limit=50&sort=position')
assert.equal(lessons.totalDocs,10)
assert.equal(lessons.docs.filter(x=>x.youtubeUrl).length,9)
assert(lessons.docs.every(x=>x.state==='published'))
writeFileSync(artifact('local-course-publication-proof.json'),JSON.stringify({result:'PASS',apply,publish,writes,orderedLessons:lessons.docs.map(l=>({id:l.id,title:l.title,youtubeUrl:l.youtubeUrl??null,state:l.state}))},null,2))
const learner=await request('users','POST',{email:'learner-course@proof.invalid',password,name:'Owned course learner',role:'learner',testUser:true})
await request('enrollments','POST',{user:learner.id,course:4})
const login=await request('users/login','POST',{email:'learner-course@proof.invalid',password})
const outsider = await request('users','POST',{email:'outsider-course@proof.invalid',password,name:'Owned unassigned learner',role:'learner',testUser:true})
const outsiderLogin = await request('users/login','POST',{email:'outsider-course@proof.invalid',password})
const outsiderRead = await fetch(base+'/admin/api/courses/4',{headers:{Authorization:'JWT '+outsiderLogin.token},redirect:'error',signal:AbortSignal.timeout(45000)})
assert([403,404].includes(outsiderRead.status))
assert.notEqual(outsider.id,learner.id)
writeFileSync(artifact('local-learner-token'),login.token,{mode:0o600})
writeFileSync(artifact('local-course-proof.json'),JSON.stringify({result:'PASS',apply,publish,writes,orderedLessons:lessons.docs.map(l=>({id:l.id,title:l.title,youtubeUrl:l.youtubeUrl??null,state:l.state})),learnerId:learner.id,unenrolledStatus:outsiderRead.status},null,2))
console.log('PASS real Payload: exact sample upgrade, 10 units/9 videos, published, verify/apply/publish repeat no-op; owned learner fixture ready')
