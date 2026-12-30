/** Disposable local QA only. Initialize owner schema before enabling conversion commands.
 * This changes no application guard and is never imported by the application. */
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import next from 'next'
import {createServer} from 'node:http'
const url=new URL(process.env.DATABASE_URL||'')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55519');assert.match(url.pathname,/^\/task119(?:_[a-z0-9]+)?$/);assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false');assert.equal(process.env.WAITLIST_CONVERSION_ENABLED,'false')
const payload=await getPayload({config})
// An unrelated local-only enrollment lets the shared signed-in navigation render
// without conflating access to Masa with access to the overall learner shell.
const {docs}=await payload.find({collection:'courses',where:{slug:{equals:'local-simulation-navigation'}},limit:1})
const nav=docs[0]??await payload.create({collection:'courses',data:{title:'Local navigation fixture',slug:'local-simulation-navigation',format:'document',state:'draft'}})
await payload.db.pool.query("INSERT INTO enrollments(user_id,course_id) SELECT id,$1 FROM users WHERE test_user=true AND role='learner' ON CONFLICT(course_id,user_id) DO NOTHING",[nav.id])
process.env.WAITLIST_CONVERSION_ENABLED='true'
const app=next({dev:true,hostname:'127.0.0.1',port:8919,webpack:true})
await app.prepare()
const handle=app.getRequestHandler()
const server=createServer((req,res)=>{handle(req,res)})
await new Promise<void>(resolve=>server.listen(8919,'127.0.0.1',resolve))
console.log('TASK119_LOCAL_READY')
await new Promise(()=>{})
