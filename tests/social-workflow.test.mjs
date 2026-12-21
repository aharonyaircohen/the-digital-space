import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import YAML from 'yaml'
const workflow=YAML.parse(readFileSync(new URL('../.github/workflows/pr-checks.yml',import.meta.url),'utf8'))
// Job env is evaluated before a runner is allocated. runner.* is available in
// step env only; GitHub rejects the entire workflow before creating check runs.
function runnerReferencesInJobEnv(jobs) {
 return Object.entries(jobs).flatMap(([job,definition])=>Object.entries(definition.env||{})
  .filter(([,value])=>typeof value==='string' && /\$\{\{[^}]*\brunner\./.test(value)).map(([key])=>job+'.env.'+key))
}
test('all PR workflow job environments avoid unavailable runner context',()=>{
 assert.deepEqual(runnerReferencesInJobEnv(workflow.jobs),[])
 const job=workflow.jobs['public-social-metadata']
 assert.ok(job)
 const production=job.steps.find(step=>step.name==='Production-rendered metadata with disposable fixtures and no outbound connections')
 assert.equal(production.env.TMPDIR,'${{ runner.temp }}')
 assert.match(production.env.PUBLIC_SOCIAL_BROWSER_MODULE,/runner\.temp/)
})
test('workflow regression detects the rejected job-level runner.temp expression',()=>{
 const jobs=structuredClone(workflow.jobs)
 jobs['public-social-metadata'].env.TMPDIR='${{ runner.temp }}'
 assert.deepEqual(runnerReferencesInJobEnv(jobs),['public-social-metadata.env.TMPDIR'])
})
