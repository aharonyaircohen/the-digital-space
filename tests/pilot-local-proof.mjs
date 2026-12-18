import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'

const run = (file,args,env=process.env) => execFileSync(file,args,{stdio:'inherit',env,timeout:45000})
run(process.execPath,['tests/r2-migration-proof.mjs'])
run('npm',['exec','--','payload','run','tests/site-content-db.ts'])
const rejected = spawnSync('npm',['run','pilot:seed'],{env:{...process.env,APP_ENV:'production',SERVER_URL:'https://pilot-proof.example.invalid',
  R2_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',R2_BUCKET:'private-media',
  R2_ACCESS_KEY_ID:'fixture-key',R2_SECRET_ACCESS_KEY:'fixture-secret'},encoding:'utf8',timeout:15000})
assert.equal(rejected.status,1)
assert.match(rejected.stderr,/pilot:seed requires APP_ENV=staging/)
const output = execFileSync('npm',['exec','--','payload','run','tests/pilot-db.ts'],
  {encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:45000})
process.stdout.write(output)
const proofs = [...output.matchAll(/^PILOT_FIXTURE (\{.*\})$/gm)]
assert.equal(proofs.length,1,'Pilot proof must return its actual media path')
const {mediaPath} = JSON.parse(proofs[0][1])
assert.match(mediaPath, /^\/api\/media\/file\/[a-f0-9-]+-course-hub-pilot-synthetic\.pdf$/)
run(process.execPath,['staging/pilot-smoke.mjs'],{...process.env,PILOT_BASE_URL:process.env.PROOF_BASE_URL,
  PILOT_MEDIA_PATH:mediaPath,PILOT_WEBHOOK_EXPECT:'disabled'})
const login = await fetch(new URL('/api/users/login',process.env.PROOF_BASE_URL), {
  method:'POST',headers:{'content-type':'application/json','connection':'close'},
  body:JSON.stringify({email:'admin@proof.invalid',password:process.env.PROOF_ADMIN_PASSWORD}),
})
assert.equal(login.status,200)
const {token} = await login.json()
assert.ok(token)
const download = await fetch(new URL(mediaPath,process.env.PROOF_BASE_URL), {
  headers:{authorization:'JWT ' + token,'connection':'close'},
})
assert.equal(download.status,200,'Actual generated pilot PDF is retrievable by an administrator')
assert.deepEqual(Buffer.from(await download.arrayBuffer()),
  readFileSync(path.join(process.env.PAYLOAD_MEDIA_DIR,decodeURIComponent(mediaPath.split('/').at(-1)))))
console.log('PASS actual immutable pilot PDF path: unauthenticated denial and authenticated byte-exact download.')
