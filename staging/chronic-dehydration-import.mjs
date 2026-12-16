import {readFileSync, openSync, fstatSync, lstatSync, closeSync, unlinkSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {parseEnv} from 'node:util'
import {fileURLToPath} from 'node:url'
import {ORIGIN, SERVICE, makePlan, importSample, requireSafeId} from './chronic-dehydration-plan.mjs'

export function assertHosting(service, env) {
  if (service.id !== SERVICE || service.branch !== 'develop' || service.url !== ORIGIN ||
      env.APP_ENV !== 'staging' || env.EMAIL_SENDING_ENABLED !== 'false') throw new Error('UNSAFE_HOSTING')
}

// Render responses pass through jq before any use or reporting. No secrets in
// argv, artifacts, error messages, or returned proof.
export function hostingProof() {
  const {RENDER_API_KEY: key} = parseEnv(readFileSync('/srv/ops/secrets/render.env', 'utf8'))
  if (!key || !/^[\w-]+$/.test(key)) throw new Error('RENDER_CREDENTIALS')
  const read = (suffix, filter) => {
    const raw = execFileSync('curl', ['--config', '-', '--fail', '--silent', '--max-time', '45',
      `https://api.render.com/v1/services/${SERVICE}${suffix}`], {
      input: `header = "Authorization: Bearer ${key}"\n`, stdio: ['pipe', 'pipe', 'pipe'], timeout: 50000,
    })
    return JSON.parse(execFileSync('jq', ['-ce', filter], {input: raw, timeout: 5000}))
  }
  const service = read('', '{id,branch,url:.serviceDetails.url}')
  const env = read('/env-vars?limit=100', '[.[] | .envVar | select(.key == "APP_ENV" or .key == "EMAIL_SENDING_ENABLED")] | map({key:.key,value:.value}) | from_entries')
  assertHosting(service, env)
  return {service, env}
}

export function assertAdmin(user) {
  requireSafeId(user?.id)
  if (user.id === 4 || user.role !== 'admin' || user.testUser !== true || user.disabled) throw new Error('UNSAFE_ADMIN')
}

export async function connect(plan, credentials, fetcher = fetch) {
  const request = async (path, method, data, token) => {
    // Restrict both the endpoint and complete create payload. All other writes
    // (including autosave, registrations and progress) are impossible here.
    const login = path === 'users/login' && method === 'POST' && !token
    const course = path === 'courses' && JSON.stringify(data) === JSON.stringify(plan.course)
    const lesson = path === 'lessons' && data &&
      JSON.stringify(data) === JSON.stringify({...plan.lesson, course: data.course})
    if (lesson) requireSafeId(data.course)
    const read = method === 'GET' && /^(courses|lessons)(\?|\/[1-9]\d*(?:\?|$))/.test(path) && !path.includes('#')
    if (!login && !read && !(method === 'POST' && token && (course || lesson))) throw new Error('REQUEST_BLOCKED')
    const url = new URL(`${ORIGIN}/admin/api/${path}`)
    if (url.origin !== ORIGIN || !url.pathname.startsWith('/admin/api/')) throw new Error('ORIGIN_BLOCKED')
    const res = await fetcher(url, {method, redirect: 'error', signal: AbortSignal.timeout(45000),
      headers: {'Content-Type': 'application/json', Origin: ORIGIN, ...(token ? {Authorization: `JWT ${token}`} : {})},
      ...(data ? {body: JSON.stringify(data)} : {})})
    if (!res.ok) throw new Error(`REST_${res.status}`)
    const result = await res.json()
    return login ? result : result.doc ?? result
  }
  const login = await request('users/login', 'POST', credentials)
  assertAdmin(login.user)
  if (typeof login.token !== 'string' || !login.token) throw new Error('MISSING_TOKEN')
  return {
    get: path => request(path, 'GET', undefined, login.token),
    post: (path, data) => request(path, 'POST', data, login.token),
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length !== 1 || !['--apply', '--verify'].includes(args[0])) throw new Error('USE_APPLY_OR_VERIFY')
  const plan = makePlan(readFileSync(new URL('./content/chronic-dehydration-1/course1-units.md', import.meta.url)))
  const proof = hostingProof()
  const values = parseEnv(readFileSync('/srv/ops/secrets/portal-staging-admin-qa.env', 'utf8'))
  if (!values.STAGING_ADMIN_QA_EMAIL || !values.STAGING_ADMIN_QA_PASSWORD) throw new Error('ADMIN_CREDENTIALS')
  const api = await connect(plan, {email: values.STAGING_ADMIN_QA_EMAIL, password: values.STAGING_ADMIN_QA_PASSWORD})
  const lockPath = '/srv/codex/staging.lock'
  let lock
  let owned
  try {
    if (args[0] === '--apply') {
      lock = openSync(lockPath, 'wx', 0o600)
      owned = fstatSync(lock)
    }
    const result = await importSample(api, plan, {verifyOnly: args[0] === '--verify'})
    // Read back from storage, independently of create responses.
    const verified = await importSample(api, plan, {verifyOnly: true})
    console.log(JSON.stringify({...result, verified: verified.writes === 0, hosting: proof}))
  } finally {
    if (lock !== undefined) {
      const current = lstatSync(lockPath)
      if (current.dev === owned.dev && current.ino === owned.ino) unlinkSync(lockPath)
      closeSync(lock)
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => {console.error('CHRONIC_DEHYDRATION_IMPORT_FAILED'); process.exitCode = 1})
}
