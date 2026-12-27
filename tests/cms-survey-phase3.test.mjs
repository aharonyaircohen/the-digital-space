import assert from 'node:assert/strict'
import test from 'node:test'
import {encodeStudentCsv} from '../students/csv.ts'
import {learnerReturn} from '../auth/learner-return.ts'
import {parse} from 'csv-parse/sync'
import {readFileSync} from 'node:fs'

test('CSV neutralizes formulas behind all ASCII control prefixes and keeps RFC4180 content',()=>{
  const prefixes=['',' ','\t','\r','\n','\u0000','\u0001','\u001b','\u001f','\u007f','\ufeff']
  const unsafe=prefixes.flatMap(prefix=>['=SUM(1,2)','+1','-1','@cmd'].map(value=>prefix+value))
  const records=parse(encodeStudentCsv(['answer'],[...unsafe.map(value=>[value]),['comma, quote " and\r\nline'],[3]]),{bom:true})
  for(let i=0;i<unsafe.length;i++)assert.equal(records[i+1][0],"'"+unsafe[i])
  assert.equal(records.at(-2)[0],'comma, quote " and\r\nline')
  assert.equal(records.at(-1)[0],'3')
})
test('standalone login return accepts only canonical relative slugs',()=>{
  assert.equal(learnerReturn('/surveys/phase3-fixture'),'/surveys/phase3-fixture')
  for(const path of ['//evil.invalid/surveys/a','/surveys/a?x=1','/surveys/%2e%2e','/surveys/a/b','/surveys/a\n','/surveys/a#x'])assert.equal(learnerReturn(path),'/learn')
})
test('parity CLI has no Payload bootstrap or mutating migration imports and starts read only',()=>{
  const source=readFileSync(new URL('../surveys/parity-readonly.mjs',import.meta.url),'utf8')
  assert.match(source,/import \{Pool\} from 'pg'/)
  assert.match(source,/import \{parity,dryRun\} from '\.\/phase2.mjs'/)
  assert.doesNotMatch(source,/import .*\b(backfill|cutover|rollback|getPayload)\b/)
  assert.match(source,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/)
})
