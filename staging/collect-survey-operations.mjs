#!/usr/bin/env node
// Operations only. GET-only Render access; never import this module into runtime.
import {execFileSync} from 'node:child_process'
import {readFile, writeFile} from 'node:fs/promises'
import {createHash, createPrivateKey, randomUUID} from 'node:crypto'
import {CompactSign, importPKCS8} from 'jose'
import {stagingIdentity} from './survey-operations.mjs'

export async function collectPages(get, path, key) {
  const result = [], seen = new Set()
  let cursor = ''
  for (let page = 0; page < 100; page++) {
    const rows = await get(`${path}${path.includes('?')?'&':'?'}limit=100${cursor?'&cursor='+encodeURIComponent(cursor):''}`)
    if (!Array.isArray(rows) || rows.length > 100) throw new Error('Invalid inventory')
    if (!rows.length) return result
    for (const row of rows) {
      if (!row[key] || typeof row.cursor !== 'string') throw new Error('Incomplete inventory')
      result.push(row[key])
    }
    const next = rows.at(-1).cursor
    if (!next || seen.has(next)) throw new Error('Invalid pagination')
    seen.add(next); cursor = next
    // Always request the next page, including after a short page.
  }
  throw new Error('Inventory truncated')
}
export function checkProviderEvidence(service, deployments, database, services, jobs, commit, record) {
  const d = service.serviceDetails
  if (service.id !== stagingIdentity.service || service.type !== 'web_service' || service.branch !== 'develop'
    || service.autoDeploy !== 'no' || service.suspended !== 'not_suspended' || d?.numInstances !== 1 || d.plan !== 'free'
    || d.url !== `https://${stagingIdentity.hostname}` || d.autoscaling?.enabled === true) throw new Error('Unsafe service')
  const live = deployments.filter(x=>x.status==='live')
  if (live.length !== 1 || live[0].commit?.id !== commit || deployments.some(x=>!['live','deactivated','canceled','build_failed','update_failed'].includes(x.status))) throw new Error('Unsafe deployments')
  if (database.id !== stagingIdentity.databaseId || database.databaseName !== stagingIdentity.database
    || !Array.isArray(database.ipAllowList) || database.ipAllowList.length !== 0 || database.status !== 'available') throw new Error('Unsafe database')
  if (!services.some(x=>x.id===service.id) || jobs.some(x=>!['succeeded','failed','canceled'].includes(x.status))) throw new Error('Active or unknown jobs')
  // Render does not expose a complete DB-client relationship graph or CLI
  // process inventory. A detailed trusted record closes precisely that gap.
  if (!record || Object.keys(record).sort().join(',') !== 'holdId,reviewedServices,statement'
    || !/^[a-zA-Z0-9_-]{16,100}$/.test(record.holdId) || typeof record.statement !== 'string'
    || record.statement.length < 80 || record.statement.length > 2000
    || !Array.isArray(record.reviewedServices) || record.reviewedServices.length !== services.length
    || services.some(s=>!record.reviewedServices.includes(s.id)) || new Set(record.reviewedServices).size !== services.length) throw new Error('Detailed operator inventory required')
  return live[0]
}


/** Provider JSON crosses jq projection before validation, evidence or signing. */
export async function readProviderJson(path, apiKey, fetcher = fetch) {
  let projection
  const resource = path.split('?')[0]
  if (resource === '/services/'+stagingIdentity.service) {
    projection = '{id,type,branch,autoDeploy,suspended,serviceDetails:{numInstances:.serviceDetails.numInstances,plan:.serviceDetails.plan,url:.serviceDetails.url,autoscaling:.serviceDetails.autoscaling}}'
  } else if (resource === '/services/'+stagingIdentity.service+'/deploys') {
    projection = '[.[] | {cursor,deploy:(.deploy | {id,status,commit:{id:.commit.id},finishedAt})}]'
  } else if (resource === '/services') {
    projection = '[.[] | {cursor,service:(.service | {id,name,type,environmentId,projectId})}]'
  } else if (resource === '/postgres/'+stagingIdentity.databaseId) {
    projection = '{id,databaseName,status,ipAllowList}'
  } else if (resource === '/services/'+stagingIdentity.service+'/jobs') {
    projection = '[.[] | {cursor,job:(.job | {id,status})}]'
  } else throw new Error('Unapproved provider resource')
  const response = await fetcher('https://api.render.com/v1'+path, {
    method:'GET',headers:{Authorization:`Bearer ${apiKey}`},signal:AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error('Provider request failed')
  const projected = execFileSync('jq', ['-ce', projection], {
    input:await response.text(),encoding:'utf8',timeout:5000,maxBuffer:8*1024*1024,stdio:['pipe','pipe','pipe'],
  })
  return JSON.parse(projected)
}

export async function collectProviderEvidence(get) {
  const service = await get('/services/'+stagingIdentity.service)
  const deployments = await collectPages(get,'/services/'+stagingIdentity.service+'/deploys','deploy')
  const services = await collectPages(get,'/services','service')
  const database = await get('/postgres/'+stagingIdentity.databaseId)
  const jobs = await collectPages(get,'/services/'+stagingIdentity.service+'/jobs','job')
  return {service,deployments,services,database,jobs}
}

async function main() {
  if (process.argv.length !== 6) throw new Error('Usage: collector COMMIT OPERATOR_RECORD PRIVATE_KEY OUTPUT')
  const [, , commit,recordPath,keyPath,output] = process.argv
  if (!/^[a-f0-9]{40}$/.test(commit) || !process.env.RENDER_API_KEY) throw new Error('Configuration missing')
  const observedStart = Date.now()
  const get = path => readProviderJson(path, process.env.RENDER_API_KEY)
  const {service,deployments,services,database,jobs} = await collectProviderEvidence(get)
  const record = JSON.parse(await readFile(recordPath,'utf8'))
  const deploy = checkProviderEvidence(service,deployments,database,services,jobs,commit,record)
  const observedEnd = Date.now()
  if (observedEnd-observedStart > 60000) throw new Error('Recollect fresh evidence')
  const evidence = {service,deployments,database,services:services.map(s=>({id:s.id,type:s.type,environmentId:s.environmentId,projectId:s.projectId})),jobs,record}
  const manifest = {version:1,purpose:'survey-staging-initial-cutover',environment:'staging',...stagingIdentity,
    deploy:deploy.id,commit,expectedEpoch:0,operationId:randomUUID(),holdId:record.holdId,operatorRecord:record.statement,
    evidenceHash:createHash('sha256').update(JSON.stringify(evidence)).digest('hex'),observedStart,observedEnd,issuedAt:Date.now(),expiresAt:observedStart+120000}
  const pem = await readFile(keyPath,'utf8')
  if (createPrivateKey(pem).asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 required')
  const manifestJws = await new CompactSign(Buffer.from(JSON.stringify(manifest))).setProtectedHeader({alg:'EdDSA',typ:'cms-survey-cutover+jws'}).sign(await importPKCS8(pem,'EdDSA'))
  // Refuse to overwrite any artifact. No provider credentials or private keys.
  await writeFile(output+'.evidence.json',JSON.stringify(evidence),{mode:0o600,flag:'wx'})
  await writeFile(output,JSON.stringify({manifest:manifestJws}),{mode:0o600,flag:'wx'})
  console.log('Fresh staging operations envelope written; maintain hold through commit or rollback.')
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main().catch(()=>{console.error('Operations collection refused; inspect provider schema and trusted inventory. No mutation performed.');process.exitCode=1})
}
