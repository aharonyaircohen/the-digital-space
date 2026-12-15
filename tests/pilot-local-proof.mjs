import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'

const run = (file,args,env=process.env) => execFileSync(file,args,{stdio:'inherit',env,timeout:45000})
run(process.execPath,['tests/r2-migration-proof.mjs'])
run('npm',['exec','--','payload','run','tests/site-foundation-db.ts'])
const rejected = spawnSync('npm',['run','pilot:seed'],{env:{...process.env,APP_ENV:'production',SERVER_URL:'https://pilot-proof.example.invalid',
  R2_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',R2_BUCKET:'private-media',
  R2_ACCESS_KEY_ID:'fixture-key',R2_SECRET_ACCESS_KEY:'fixture-secret'},encoding:'utf8',timeout:15000})
assert.equal(rejected.status,1)
assert.match(rejected.stderr,/pilot:seed requires APP_ENV=staging/)
run('npm',['exec','--','payload','run','tests/pilot-db.ts'])
run(process.execPath,['staging/pilot-smoke.mjs'],{...process.env,PILOT_BASE_URL:process.env.PROOF_BASE_URL,PILOT_WEBHOOK_EXPECT:'disabled'})
