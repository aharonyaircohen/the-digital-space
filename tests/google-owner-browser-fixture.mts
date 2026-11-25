// Local role/cookie fixture; Auth controllers and Payload HTTP handlers are real,
// while the provider and visible page shell intentionally are not.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import type {Payload} from 'payload'
import { buildGoogleAdminHandlers } from '../auth/google-admin-handlers'
import { adminStore } from '../auth/google-admin-store'
import { googleAdminCookie, type GoogleAdminConfig } from '../auth/google-admin-config'

export async function proveWithChromium({payload,settings,learnerCookie,learnerID,ownerSubject,rest}: {
 payload:Payload;settings:GoogleAdminConfig;learnerCookie:string;learnerID:number;ownerSubject:string;
 rest(path:string,cookie:string):Promise<Response>;
}) {
 const {principalID}=settings
 let origin='', nonce=''
 const admin=buildGoogleAdminHandlers({
  config:()=>({...settings,origin}),
  async store(s){return adminStore(payload,s)},
  async verify(){return {aud:settings.clientID,iss:settings.issuer,sub:ownerSubject,nonce}},
  audit(){},
 })
 const fixture=createServer(async (req,res)=>{
  try {
   const path=req.url||'/'
   const cookies=req.headers.cookie||''
   if(req.method==='GET'&&path==='/__fixture/learner'){
    res.writeHead(204,{'Set-Cookie':learnerCookie+'; Path=/; HttpOnly; Secure; SameSite=Lax'}).end();return
   }
   if(req.method==='GET'&&path==='/admin/login'){
    res.writeHead(200,{'Content-Type':'text/html','Set-Cookie':'g_csrf_token=fixture-csrf; Path=/admin; HttpOnly; SameSite=Lax'}).end(
     `<button id="owner">Google owner fixture</button><script>document.querySelector("#owner").onclick=async()=>{const r=await fetch("/admin/auth/google/attempt",{method:"POST"});if(!r.ok)throw Error("attempt");const form=document.createElement("form");form.method="post";form.action="/admin/auth/google/callback";for(const [name,value] of Object.entries({credential:"fixture-token",g_csrf_token:"fixture-csrf"})){const field=document.createElement("input");field.name=name;field.value=value;form.append(field)}document.body.append(form);form.submit()};</script>`)
    return
   }
   if(req.method==='GET'&&path==='/admin'){
    const {user}=await(await rest('/admin/api/users/me',cookies)).json()
    if(user?.id!==principalID){res.writeHead(403).end('Not admin');return}
    res.writeHead(200,{'Content-Type':'text/html'}).end(`<h1>Owner admin fixture</h1><button id="exit">Exit admin fixture</button><script>document.querySelector("#exit").onclick=async()=>{const r=await fetch("/admin/auth/google/logout",{method:"POST"});if(r.ok)location.replace("/admin/login")};</script>`)
    return
   }
   let result:Response
   if(req.method==='GET'&&['/api/users/me','/admin/api/users/me'].includes(path)){
    if(path.startsWith('/api/')) assert.ok(!cookies.includes(googleAdminCookie+'='),'Browser sent admin cookie to learner API')
    result=await rest(path,cookies)
   } else if(req.method==='POST'&&path.startsWith('/admin/auth/google/')){
    const data=[]
    for await(const chunk of req)data.push(chunk)
    const input=new Request(origin+path,{method:'POST',headers:req.headers as Record<string,string>,body:Buffer.concat(data)})
    if(path.endsWith('/attempt')){
     result=await admin.attempt(input)
     if(result.ok)nonce=(await result.clone().json()).nonce
    } else if(path.endsWith('/callback'))result=await admin.callback(input)
    else if(path.endsWith('/logout'))result=await admin.logout(input)
    else {res.writeHead(404).end();return}
   } else {res.writeHead(404).end();return}
   for(const [key,value]of result.headers)if(key!=='set-cookie')res.setHeader(key,value)
   const cookiesOut=result.headers.getSetCookie()
   if(cookiesOut.length)res.setHeader('Set-Cookie',cookiesOut)
   res.writeHead(result.status).end(await result.text())
  } catch {res.writeHead(500).end('Fixture error')}
 })
 fixture.listen(0,'127.0.0.1')
 await once(fixture,'listening')
 try {
  const addr=fixture.address()
  if(!addr||typeof addr==='string')throw Error('Loopback unavailable')
  origin='http://127.0.0.1:'+addr.port
  const child=spawn(process.env.PYTHON||'python3',['tests/google_owner_admin_browser.py',origin,String(principalID),String(learnerID)],{stdio:'inherit'})
  const watchdog=setTimeout(()=>child.kill('SIGKILL'),60_000)
  try{const[code]=await once(child,'exit');assert.equal(code,0)}finally{clearTimeout(watchdog)}
 } finally {
  fixture.closeAllConnections()
  await new Promise<void>(resolve=>fixture.close(()=>resolve()))
 }
}
