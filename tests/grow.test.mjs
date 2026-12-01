import assert from 'node:assert/strict'
import test from 'node:test'
import { approvalForm, deliverGrow } from '../grow/approve.ts'
import { readGrowConfig } from '../grow/config.ts'
import { approvalDataForStorage, approvalFields, growNotification, parseGrowBody, reviewReason } from '../grow/notification.ts'
import { growHash, matchesGrowHash, newGrowToken, validGrowToken } from '../grow/token.ts'
import { readWebhookBody } from '../integrations/webhook-body.ts'

const modern = {data:{transactionId:'txn-one',transactionToken:'token-one',statusCode:'2',sum:'5.50',
  payerEmail:'payer@example.invalid',payerPhone:'050-0000000',fullName:'לומד לדוגמה',paymentLinkProcessId:'page-one',
  dynamicFields:[{label:'כתובת Gmail לכניסה',value:' LEARNER@EXAMPLE.INVALID '}]}}

test('Grow JSON maps installments to the Gmail login and preserves the payment contact', async () => {
  const {receipt,approval} = growNotification(await parseGrowBody(Buffer.from(JSON.stringify(modern)), 'application/json;charset=utf-8'))
  assert.equal(receipt.eventId, 'txn:txn-one')
  assert.equal(receipt.paid, true)
  assert.equal(receipt.sum,'5.50')
  assert.equal(receipt.loginEmail,'learner@example.invalid')
  assert.equal(receipt.payerEmail,'payer@example.invalid')
  assert.equal(receipt.payerPhone,'+972500000000')
  assert.equal(approval.transactionToken,'token-one')
  assert.equal(growNotification({data:{...modern.data,statusCode:'1'}}).receipt.paid,false)
  assert.equal(growNotification({data:{...modern.data,dynamicFields:[{key:'gmail',value:'invalid'}]}}).receipt.loginEmail,'payer@example.invalid')
})

test('approvalDataForStorage omits cardExp but keeps other approval fields', async () => {
  const payload = {data:{...modern.data, cardSuffix:'1234', cardType:'Visa', cardTypeCode:'1', cardBrand:'Visa', cardBrandCode:'1', cardExp:'1299'}}
  const {approval} = growNotification(await parseGrowBody(Buffer.from(JSON.stringify(payload)), 'application/json;charset=utf-8'))
  const stored = approvalDataForStorage(approval)
  assert.ok(stored)
  assert.equal(stored.cardSuffix, '1234')
  assert.equal(stored.cardType, 'Visa')
  assert.equal(stored.cardTypeCode, '1')
  assert.equal(stored.cardBrand, 'Visa')
  assert.equal(stored.cardBrandCode, '1')
  assert.equal('cardExp' in stored, false)
  const json = JSON.stringify(stored)
  assert.equal(json.includes('1299'), false)
  assert.equal(json.includes('cardExp'), false)
})

test('Grow bracketed form and multipart payloads and legacy variants', async () => {
  const data = {
    'data[transactionId]':'txn-one','data[statusCode]':'2','productData[0][name]':'fixture',
    'data[dynamicFields][0][fieldKey]':'gmail','data[dynamicFields][0][fieldValue]':'form@example.invalid',
  }
  const form = new FormData()
  for (const [key,value] of Object.entries(data)) form.set(key,value)
  const multipart = new Response(form)
  for (const [bytes,type] of [[Buffer.from(new URLSearchParams(data).toString()),'application/x-www-form-urlencoded'],
    [Buffer.from(await multipart.arrayBuffer()),multipart.headers.get('content-type')]]) {
    const parsed = await parseGrowBody(bytes,type)
    assert.equal(parsed.productData[0].name,'fixture')
    assert.equal(growNotification(parsed).receipt.loginEmail,'form@example.invalid')
  }
  const legacy = await parseGrowBody(Buffer.from('transactionCode=abc&asmachta=1&paymentSum=5.50&purchaseCustomField%5Bgmail%5D=legacy%40example.invalid'), 'application/x-www-form-urlencoded')
  assert.equal(growNotification(legacy).receipt.paid,true)
  assert.equal(growNotification(legacy).receipt.eventId,'code:abc')
  assert.equal(growNotification(legacy).receipt.loginEmail,'legacy@example.invalid')
  assert.equal(growNotification(legacy).approval,null)
  assert.equal(growNotification({transactionCode:'abc'}).receipt.paid,false)
})

test('Grow rejects malformed and unsafe forms and caps the reader at 64 KiB', async () => {
  assert.equal(await parseGrowBody(Buffer.from('bad'), 'application/json'),null)
  assert.equal(await parseGrowBody(Buffer.from('data%5B__proto__%5D%5Bx%5D=a'), 'application/x-www-form-urlencoded'),null)
  assert.equal(await parseGrowBody(Buffer.from('data=a&data%5Bx%5D=a'), 'application/x-www-form-urlencoded'),null)
  const {body,oversized} = await readWebhookBody(new Request('https://test.example.invalid',{method:'POST',body:Buffer.alloc(65537)}))
  assert.equal(body.length,65536)
  assert.equal(oversized,true)
})

test('Grow reviews unknown course, missing address, underpayment and page mismatch', () => {
  const {receipt} = growNotification(modern)
  assert.equal(reviewReason(receipt,{expected_sum:'5.50',page_id:'page-one'}),null)
  assert.equal(reviewReason(receipt,{expected_sum:'5.51',page_id:'page-one'}),'sum_mismatch')
  assert.equal(reviewReason(receipt,{expected_sum:null,page_id:'other-page'}),'page_mismatch')
  assert.equal(reviewReason(receipt,undefined),'unknown_course')
  assert.equal(reviewReason({...receipt,loginEmail:null},{expected_sum:null,page_id:null}),'missing_email')
})

test('Grow token uses 32 random bytes and its SHA-256 hash is verified', () => {
  const token = newGrowToken()
  assert.equal(validGrowToken(token),true)
  assert.notEqual(token,growHash(token))
  assert.equal(matchesGrowHash(token,growHash(token)),true)
  assert.equal(matchesGrowHash(newGrowToken(),growHash(token)),false)
  assert.equal(matchesGrowHash(token,undefined),false)
})

test('Grow is opt-in with only the official endpoints and paired approval credentials', () => {
  assert.deepEqual(readGrowConfig({}),{enabled:false,approval:undefined})
  assert.equal(readGrowConfig({GROW_ENABLED:'true'}).approval,undefined)
  assert.throws(() => readGrowConfig({GROW_ENABLED:'true',GROW_PAGE_CODE:'page'}),/together/)
  assert.throws(() => readGrowConfig({GROW_API_BASE:'https://secure.meshulam.co.il.example.invalid'}),/GROW_API_BASE/)
  assert.throws(() => readGrowConfig({GROW_ENABLED:'1'}),/GROW_ENABLED/)
})

test('Grow approval posts the allowlisted multipart fields, sanitizes refusals and retries service errors', async () => {
  const {approval:config} = readGrowConfig({GROW_ENABLED:'true',GROW_PAGE_CODE:'page',GROW_USER_ID:'fixture'})
  const fields = {...Object.fromEntries(approvalFields.map(key => [key,'fixture-' + key])),cardNumber:'do-not-send'}
  assert.deepEqual(Array.from(approvalForm(config,fields).keys()),['pageCode','userId',...approvalFields])
  assert.equal(await deliverGrow(config,fields, async (url,options) => {
    assert.equal(url,'https://secure.meshulam.co.il/api/light/server/1.0/approveTransaction')
    assert.equal(options.redirect,'error')
    assert.equal(options.method,'POST')
    assert.ok(options.body instanceof FormData)
    assert.equal(options.body.get('userId'),'fixture')
    return Response.json({status:'1'})
  }),null)
  const refused = await deliverGrow(config,fields,async () => Response.json({status:0,err:{id:123,message:'sensitive@example.invalid'}}))
  assert.deepEqual(refused,{code:'grow_rejected_123',permanent:true})
  assert.deepEqual(await deliverGrow(config,fields,async () => new Response(null,{status:502})),
    {code:'grow_http_502',permanent:false,retryAfter:undefined})
})
