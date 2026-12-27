import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import {decorateServerResponse} from '../staging/gate/server.mjs'

test('outer final headers win for errors, redirects and static cache policies, preserving cookies and RSC Vary', async () => {
  const server=http.createServer((request,response)=>{
    decorateServerResponse(response)
    response.setHeader('Cache-Control','public, max-age=31536000, immutable')
    response.setHeader('Vary','RSC')
    response.setHeader('Set-Cookie',['first=one; HttpOnly','second=two; HttpOnly'])
    const status=Number(request.url.slice(1))
    if(status===500)response.writeHead(status,'Fixture Error',{'X-Robots-Tag':'index','Cache-Control':'public',Vary:'Next-Router-State-Tree'})
    else response.writeHead(status,['X-Robots-Tag','index','Cache-Control','public','Vary','Next-Url'])
    response.end('fixture')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try {
    for(const status of [200,301,302,307,308,400,404,500,503]) {
      const response=await new Promise((resolve,reject)=>{
        http.get(`http://127.0.0.1:${server.address().port}/${status}`,res=>{res.resume();res.on('end',()=>resolve(res))}).on('error',reject)
      })
      assert.equal(response.statusCode,status)
      assert.equal(response.headers['x-robots-tag'],'noindex, nofollow')
      assert.equal(response.headers['cache-control'],'private, no-store, max-age=0')
      assert.equal(response.headers['surrogate-control'],'no-store')
      assert.match(response.headers.vary,/RSC/);assert.match(response.headers.vary,/Cookie/)
      assert.match(response.headers.vary,status===500?/Next-Router-State-Tree/:/Next-Url/)
      assert.deepEqual(response.headers['set-cookie'],['first=one; HttpOnly','second=two; HttpOnly'])
    }
  } finally {await new Promise(resolve=>server.close(resolve))}
})
