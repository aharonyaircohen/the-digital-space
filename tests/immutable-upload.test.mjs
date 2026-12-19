import assert from 'node:assert/strict'
import {test} from 'node:test'
import {immutableUpload} from '../cms/lifecycle.ts'

const stored = {filename:'retained.pdf',url:'/api/media/file/retained.pdf',sizes:{thumbnail:{filename:'retained-small.png'}},prefix:'articles'}
const collection = {slug:'media'}
function request(context = {skipCloudStorage:true}) {
  const req = {context,payload:{async findByID(args) {
    assert.equal(args.collection,'media')
    assert.equal(args.id,7)
    assert.equal(args.depth,0)
    assert.equal(args.req,req)
    return stored
  }}}
  return req
}

test('immutable upload accepts only identical internal S3 metadata echoes', async () => {
  const req = request()
  const args = {id:7,req,data:structuredClone(stored)}
  assert.equal(await immutableUpload({args,collection,operation:'update'}),args)
  for (const [key,value] of Object.entries({filename:'replacement.pdf',prefix:'new',_objectKey:'new',url:'/other',sizes:{thumbnail:{filename:'other.png'}}})) {
    await assert.rejects(immutableUpload({args:{id:7,req,data:{[key]:value}},collection,operation:'update'}),/Create a new upload/)
  }
})

test('internal cloud context never permits files, edits, bulk writes or ordinary identity updates', async () => {
  for (const args of [
    {id:7,req:{...request(),file:{name:'replacement.pdf'}},data:{}},
    {id:7,req:{...request(),query:{uploadEdits:{}}},data:{}},
    {where:{id:{equals:7}},req:request(),data:{filename:stored.filename}},
    {id:7,req:request({}),data:{filename:stored.filename}},
  ]) await assert.rejects(immutableUpload({args,collection,operation:'update'}),/Create a new upload/)
})

test('create retains randomized immutable filenames and metadata-only edits remain available', async () => {
  const args = {req:{file:{name:'fixture.pdf'}},data:{}}
  await immutableUpload({args,collection,operation:'create'})
  assert.match(args.req.file.name,/^[a-f0-9-]{36}-fixture\.pdf$/)
  const metadata = {id:7,req:request({}),data:{archiveReason:'Fixture'}}
  assert.equal(await immutableUpload({args:metadata,collection,operation:'update'}),metadata)
})
