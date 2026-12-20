import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'

test('private QA manifest failures never print session material or launch a browser',()=>{
  const directory=mkdtempSync(join(tmpdir(),'cms-phase3-private-qa-'))
  const secret='PRIVATE_SESSION_SENTINEL'
  const input=join(directory,'manifest.json')
  // Playwright is intentionally absent from this process environment. Rejected
  // manifests must fail before loading browser dependencies or starting Chromium.
  for(const source of [`{"adminToken":${secret}}`,JSON.stringify({origin:'https://outside.invalid',adminToken:secret}),JSON.stringify({origin:'http://127.0.0.1:8979',adminId:1,learnerId:2,courseId:1,lessonId:1,surveyId:1,revisionId:1,adminToken:secret,cases:[{key:'invalid key',role:'admin',path:'/admin'}]})]) {
    writeFileSync(input,source,{mode:0o600})
    const result=spawnSync(process.execPath,['ops/qa/cms-phase3-browser.cjs'],{encoding:'utf8',timeout:10000,env:{...process.env,NODE_PATH:'',CMS_PHASE3_QA_MANIFEST:input,CMS_PHASE3_QA_OUT:join(directory,'shots')}})
    assert.equal(result.status,1)
    assert.equal(result.stdout,'')
    assert.equal(result.stderr,'Survey QA failed.\n')
    assert.ok(!result.stderr.includes(secret) && !result.stderr.includes(source))
  }
})
