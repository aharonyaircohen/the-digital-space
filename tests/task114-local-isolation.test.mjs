import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,writeFileSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import {spawnSync} from 'node:child_process'
const require=createRequire(import.meta.url)
const guard=new URL('../ops/qa/task114-env-guard.cjs',import.meta.url).pathname
const fixtureEnv={...process.env,TASK114_UNIT:'',APP_ENV:'local',EMAIL_SENDING_ENABLED:'false',DATABASE_URL:'postgres://task114@127.0.0.1:55494/task114'}
test('local QA preload prevents Next and filesystem APIs from loading even a synthetic dotenv fixture',()=>{
  const scratch=mkdtempSync(path.join(process.env.TMPDIR||os.tmpdir(),'task114-dotenv-'))
  writeFileSync(path.join(scratch,'.env'),'SHOULD_NEVER_LOAD=fixture-only\n')
  const result=spawnSync(process.execPath,['--require',guard,'-e',`
    const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
    const file=path.join(process.argv[1],'.env');
    assert.equal(fs.existsSync(file),false);
    for(const value of [file,Buffer.from(file),require('node:url').pathToFileURL(file)])assert.throws(()=>fs.readFileSync(value),error=>error.code==='ENOENT');
    (async()=>{
      await assert.rejects(fs.promises.readFile(file),error=>error.code==='ENOENT');
      const config=require(process.argv[2]).loadEnvConfig(process.argv[1],true);
      assert.deepEqual(config.loadedEnvFiles,[]);assert.equal(process.env.SHOULD_NEVER_LOAD,undefined);
      console.log('PASS dotenv excluded before Next loading');
    })().catch(()=>process.exit(1));
  `,scratch,require.resolve('@next/env')],{env:fixtureEnv,encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,result.stderr)
  assert.match(result.stdout,/PASS dotenv excluded/)
})
test('local QA refuses other database ports and enabled sending before application startup',()=>{
  for(const env of [{...fixtureEnv,DATABASE_URL:'postgres://task114@127.0.0.1:55492/task114'},{...fixtureEnv,EMAIL_SENDING_ENABLED:'true'}]){
    const result=spawnSync(process.execPath,['--require',guard,'-e',"console.log('application started')"],{env,encoding:'utf8',timeout:15000})
    assert.notEqual(result.status,0);assert.match(result.stderr,/Task114 owned local fixture required/);assert.equal(result.stdout,'')
  }
})
