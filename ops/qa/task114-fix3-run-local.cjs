'use strict'
// Starts only NEW disposable resources. Retains evidence and container data; never deletes.
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const crypto=require('node:crypto')
const {spawn,spawnSync}=require('node:child_process')
const repo=process.env.TASK114_REPO||'/srv/codex/repos/the-digital-space'
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'task114-fix3-local-'))
const name='kod-t114-postgres55494-'+Date.now()
const shots=process.env.TASK114_SHOTS||path.join(scratch,'shots')
const node=process.execPath
const env={PATH:path.dirname(node)+':'+process.env.PATH,LANG:'C.UTF-8',APP_ENV:'local',EMAIL_SENDING_ENABLED:'false',EMAIL_PROVIDER:'log',EMAIL_TEST_SEND_ENABLED:'false',EMAIL_LINK_SECRET:crypto.randomBytes(32).toString('hex'),PAYLOAD_SECRET:crypto.randomBytes(32).toString('hex'),WAITLIST_RATE_SECRET:crypto.randomBytes(32).toString('hex'),WAITLIST_ENABLED:'true',WAITLIST_CONVERSION_ENABLED:'false',WAITLIST_EXCLUDED_EMAILS:'excluded@example.invalid',WAITLIST_ORIGIN:'http://127.0.0.1:8994',SERVER_URL:'http://127.0.0.1:8994',NEXT_PUBLIC_SERVER_URL:'http://127.0.0.1:8994',DATABASE_URL:'postgres://task114@127.0.0.1:55494/task114',PAYLOAD_MEDIA_DIR:path.join(scratch,'media'),PAYLOAD_LOCAL_BENCHMARK:'1',PAYLOAD_PROOF_DIST:'.next-proof-waitlist-'+Date.now(),REGISTRATION_OPEN:'false',GROW_ENABLED:'false',NEXT_TELEMETRY_DISABLED:'1',TMPDIR:scratch,TASK114_REPO:repo,TASK114_FIXTURES:path.join(scratch,'fixtures.json'),TASK114_SHOTS:shots,NODE_OPTIONS:'--require='+path.join(repo,'ops/qa/task114-env-guard.cjs')}
let app,created=false
function run(command,args,timeout=600000){
 const result=spawnSync(command,args,{cwd:repo,env,timeout,encoding:'utf8'})
 if(result.status!==0)throw Error('Local QA step failed: '+command+' '+args.slice(0,2).join(' '))
 return result.stdout
}
function maskedLog(file,text){
 const result=spawnSync('/usr/bin/python3',['/srv/ops/bin/task-wrapper.py','mask'],{input:text,encoding:'utf8',maxBuffer:64*1024*1024});if(result.status!==0)throw Error('Masking failed');fs.writeFileSync(file,result.stdout)
}
async function main(){
 console.log('Task114 owned local evidence: '+scratch)
 // Refuse existing listeners without touching their owners.
 for(const port of [55494,8994])await new Promise((resolve,reject)=>{
  const server=require('node:net').createServer();server.once('error',()=>reject(Error('Port already in use: '+port)));server.listen(port,'127.0.0.1',()=>server.close(resolve))
 })
 run('docker',['run','-d','--name',name,'--label','task=114','-p','127.0.0.1:55494:5432','-e','POSTGRES_USER=task114','-e','POSTGRES_DB=task114','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:16-bookworm'],30000);created=true
 for(let attempt=0;;attempt++){
  if(spawnSync('docker',['exec',name,'pg_isready','-U','task114'],{timeout:5000,stdio:'ignore'}).status===0)break
  if(attempt===30)throw Error('Disposable PostgreSQL did not become ready')
  await new Promise(resolve=>setTimeout(resolve,1000))
 }
 for(const [label,args] of [['migration',['tests/waitlist-no-headline-postgres.ts']],['fixture',['node_modules/payload/bin.js','run','tests/masa-no-headline-fixture.ts']],['build',['node_modules/next/dist/bin/next','build','--webpack']]]){
  const result=spawnSync(node,args,{cwd:repo,env,timeout:600000,encoding:'utf8',maxBuffer:64*1024*1024})
  maskedLog(path.join(scratch,label+'.log'),(result.stdout||'')+(result.stderr||''))
  if(result.status!==0)throw Error('Local '+label+' failed; see retained log')
  console.log('PASS '+label)
 }
 const log=fs.openSync(path.join(scratch,'app.log'),'w')
 app=spawn(node,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','8994'],{cwd:repo,env,stdio:['ignore','pipe','pipe']})
 const masker=spawn('/usr/bin/python3',['/srv/ops/bin/task-wrapper.py','mask'],{stdio:['pipe',log,log]});app.stdout.pipe(masker.stdin);app.stderr.pipe(masker.stdin);fs.closeSync(log)
 for(let attempt=0;;attempt++){
  try {const response=await fetch('http://127.0.0.1:8994/courses/masa-banishima/waitlist');if(response.ok)break}catch{}
  if(attempt===60)throw Error('Owned app did not become ready')
  await new Promise(resolve=>setTimeout(resolve,1000))
 }
 const result=spawnSync(node,[path.join(repo,'ops/qa/task114-fix3.cjs')],{cwd:repo,env,timeout:600000,encoding:'utf8',maxBuffer:64*1024*1024})
 maskedLog(path.join(scratch,'browser.log'),(result.stdout||'')+(result.stderr||''))
 if(result.status!==0)throw Error('Browser proof failed; see retained log')
 console.log('PASS fix3 browser screenshot and hash gate')
 console.log('PASS task114 fix3 real production Next page, disposable PostgreSQL and isolated baseline screenshot matrix: '+shots)
}
main().catch(error=>{console.error(error.message);process.exitCode=1}).finally(()=>{
 if(app)app.kill('SIGTERM')
 if(created)spawnSync('docker',['stop',name],{timeout:30000,stdio:'ignore'})
})
