import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import test from 'node:test'

test('staging verification POST body regression tests', () => {
  const env = {...process.env}
  delete env.NODE_TEST_CONTEXT
  const result = spawnSync(process.execPath, ['--experimental-test-module-mocks','--test',
    new URL('./helpers/cms-survey-verification-body.mjs',import.meta.url).pathname],
  {encoding:'utf8',timeout:30000,env})
  assert.equal(result.error,undefined)
  assert.match(result.stdout,/(?:tests|pass) 17\b/,'child must execute its assertions')
  assert.equal(result.status,0,result.stdout+result.stderr)
})
