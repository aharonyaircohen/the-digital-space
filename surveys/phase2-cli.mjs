import {open,realpath} from 'node:fs/promises'
import {resolve,relative,dirname} from 'node:path'
import {Pool} from 'pg'
import {dryRun,backfill,cutover,rollback,parity} from './phase2.mjs'

// Deliberately sandbox-only in Phase 2. Live rollout requires separate authorization.
if(process.env.EMAIL_SENDING_ENABLED!=='false') throw new Error('EMAIL_SENDING_ENABLED=false required')
const url=new URL(process.env.CMS_PHASE2_TEST_DATABASE_URL || '')
if(url.hostname!=='127.0.0.1'||url.port!=='55473'||url.pathname!=='/cms_phase2') throw new Error('Disposable Phase2 database only')
const [command,argument]=process.argv.slice(2)
const pool=new Pool({connectionString:url.href})
try {
 let result
 if(command==='dry-run') {
  const root=process.env.TMPDIR
  if(!root?.includes('cms-phase2-proof')||!argument) throw new Error('Restricted output path in Phase2 TMPDIR required')
  const target=resolve(argument),rootPath=await realpath(root),parent=await realpath(dirname(target)),rel=relative(rootPath,resolve(parent,target.split('/').at(-1)))
  if(!rel||rel.startsWith('..')||resolve(root)===target) throw new Error('Output must be inside fixture TMPDIR')
  // Exclusive creation rejects existing files and symlinks. No raw data to stdout.
  const file=await open(target,'wx',0o600)
  try {result=await dryRun(pool,{write:async record=>{await file.write(JSON.stringify(record)+'\n')}})} finally {await file.close()}
 } else if(command==='backfill') result=await backfill(pool,{batchSize:argument===undefined?100:Number(argument)})
 else if(command==='cutover') result=await cutover(pool,{oldWritersRetired:argument==='--old-writers-retired'})
 else if(command==='rollback') result=await rollback(pool)
 else if(command==='verify') result=await parity(pool)
 else throw new Error('Expected dry-run PATH | backfill [1..1000] | verify | cutover --old-writers-retired | rollback')
 console.log(JSON.stringify(result))
} finally {await pool.end()}
