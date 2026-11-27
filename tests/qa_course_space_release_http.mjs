import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {readFile, writeFile} from 'node:fs/promises'

const [phase]=process.argv.slice(2)
const root=new URL(process.env.PROOF_BASE_URL)
assert(root.protocol==='http:'&&root.hostname==='127.0.0.1'&&root.port&&!root.username&&!root.password)
const file=process.env.COURSE_RELEASE_FIXTURE_FILE
assert(file)
const title='Synthetic release sentinel'
const preset='deep-green-ripple'
const pw=()=>randomBytes(24).toString('hex')
async function request(path,{verb='GET',data,token,cookie=false,status}={}) {
  const response=await fetch(new URL(path,root),{method:verb,redirect:'manual',
    headers:{...(data?{'content-type':'application/json'}:{}),...(token?
      cookie?{cookie:'payload-token='+token}:{authorization:'JWT '+token}:{})},
    body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(25000)})
  if(status!==undefined) assert.equal(response.status,status,'native response did not match: '+path)
  return response
}
const api=async (path,opts)=> (await request(path,opts)).json()
const login=async user=> {
  const result=await api('/api/users/login',{verb:'POST',data:user,status:200})
  assert(typeof result.token==='string'&&result.token.length>0)
  return result.token
}
const write=(path,verb,data,token,status)=>api(path,{verb,data,token,status})
let f
if(phase==='seed') {
  const admin={email:'release-admin@example.invalid',password:pw()}
  const learner={email:'release-learner@example.invalid',password:pw()}
  const outsider={email:'release-outsider@example.invalid',password:pw()}
  const first=await write('/api/users/first-register','POST',admin,undefined,200)
  assert(typeof first.token==='string')
  const allowed=(await write('/api/users','POST',{...learner,role:'learner'},first.token,201)).doc
  await write('/api/users','POST',{...outsider,role:'learner'},first.token,201)
  const course=(await write('/api/courses','POST',{title,format:'document',state:'draft'},first.token,201)).doc
  const body={root:{children:[{type:'paragraph',version:1,children:[
    {type:'text',text:'Synthetic lesson body',detail:0,format:0,mode:'normal',style:'',version:1},
  ],direction:null,format:'',indent:0}],direction:null,format:'',indent:0,type:'root',version:1}}
  const lesson=(await write('/api/lessons','POST',{title:'Synthetic lesson release sentinel',course:course.id,body},first.token,201)).doc
  await write('/api/courses/'+course.id,'PATCH',{state:'published'},first.token,200)
  await write('/api/enrollments','POST',{course:course.id,user:allowed.id},first.token,201)
  f={admin,learner,outsider,course:course.id,lesson:lesson.id}
  await writeFile(file,JSON.stringify(f),{mode:0o600,flag:'wx'})
} else {
  assert(phase==='candidate'||phase==='rollback')
  f=JSON.parse(await readFile(file,'utf8'))
}
for(const id of [f.course,f.lesson]) assert(Number.isInteger(id)&&id>0&&id<=2147483647)
const [adminToken,learnerToken,outsideToken]=await Promise.all([login(f.admin),login(f.learner),login(f.outsider)])
const courseApi='/api/courses/'+f.course
const oldLesson='/learn/'+f.course+'/'+f.lesson
const target=phase==='candidate'?'/c/'+f.course+'/'+f.lesson:oldLesson
const admin=await request('/admin',{token:adminToken,cookie:true,status:200})
assert.match(await admin.text(),/Dashboard|Courses/i)
const old=await api(courseApi,{token:learnerToken,status:200})
assert.equal(old.title,title)
const allowed=await request(target,{token:learnerToken,cookie:true,status:200})
assert.match(await allowed.text(),/Synthetic lesson release sentinel/)
const guest=await request(target)
assert([303,307,308].includes(guest.status)&&guest.headers.get('location')?.startsWith('/login?next='))
const outsider=await request(target,{token:outsideToken,cookie:true,status:404})
assert(!(await outsider.text()).includes('Synthetic lesson release sentinel'))
if(phase==='candidate'){
  assert.equal(old.spaceBrandPreset??null,null)
  const doc=await write(courseApi,'PATCH',{spaceBrandPreset:preset},adminToken,200)
  assert.equal(doc.doc.spaceBrandPreset,preset)
  const course=await request('/c/'+f.course,{token:learnerToken,cookie:true,status:200})
  assert.match(await course.text(),/\bdata-course-mark="ripple"/)
}
if(phase==='rollback'){
  const edit=await write(courseApi,'PATCH',{description:'Synthetic rollback metadata edit'},adminToken,200)
  assert.equal(edit.doc.description,'Synthetic rollback metadata edit')
}
console.log('COURSE_RELEASE_HTTP phase='+phase+' result=PASS')
