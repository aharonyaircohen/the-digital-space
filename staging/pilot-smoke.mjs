import assert from 'node:assert/strict'

const base = new URL(process.env.PILOT_BASE_URL || '')
if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) {
  throw new Error('PILOT_BASE_URL must be the staging origin')
}
const media = process.env.PILOT_MEDIA_PATH || '/api/media/file/course-hub-pilot-synthetic.pdf'
if (!/^\/(?:admin\/)?api\/media\/file\/[a-z0-9_.%~-]+\.pdf$/i.test(media)) throw new Error('PILOT_MEDIA_PATH must be a protected PDF route')
const webhook = process.env.PILOT_WEBHOOK_EXPECT || 'disabled'
if (!['enabled','disabled'].includes(webhook)) throw new Error('PILOT_WEBHOOK_EXPECT must be enabled or disabled')
const request = (path, options = {}) => fetch(new URL(path,base), {redirect:'manual',signal:AbortSignal.timeout(8000),...options})

const health = await request('/api/health')
assert.equal(health.status,200,'Health route')
assert.equal((await health.json()).status,'ok')
const login = await request('/login')
assert.equal(login.status,200,'Login page')
assert.match(login.headers.get('content-type') || '', /text\/html/)
const denied = await request(media)
assert.ok([401,403].includes(denied.status), 'Unauthenticated media must be denied')
const result = await request('/api/webhooks/enroll', {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
assert.equal(result.status, webhook === 'enabled' ? 401 : 404,'Unsigned webhook behavior')
console.log('PASS pilot health, login, protected PDF denial and unsigned webhook behavior.')
