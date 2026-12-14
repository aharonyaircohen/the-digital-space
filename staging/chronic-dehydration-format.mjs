import {readFileSync, openSync, fstatSync, lstatSync, closeSync, unlinkSync} from 'node:fs'
import {parseEnv, isDeepStrictEqual} from 'node:util'
import {fileURLToPath} from 'node:url'
import {ORIGIN, makePlan, verifyCourse, verifyLesson, textBody} from './chronic-dehydration-plan.mjs'
import {hostingProof, assertAdmin} from './chronic-dehydration-import.mjs'

// Deliberately only one permitted mutation: lesson10's body in hidden course4.
export async function formatSample(api, plan, {verifyOnly = true} = {}) {
  const course = await api.get('courses/4?depth=0')
  const lesson = await api.get('lessons/10?depth=0')
  const list = await api.get('lessons?where[course][equals]=4&depth=0&limit=2')
  if (course.id !== 4 || lesson.id !== 10 || list.totalDocs !== 1 || list.hasNextPage || list.docs?.[0]?.id !== 10) throw new Error('TARGET_MISMATCH')
  verifyCourse(course, plan)
  verifyLesson(lesson, 4, plan)
  if (isDeepStrictEqual(lesson.body, plan.lesson.body)) return {writes: 0, formatted: true}
  if (!isDeepStrictEqual(lesson.body, textBody(plan.lessonText))) throw new Error('BODY_MISMATCH')
  if (verifyOnly) return {writes: 0, formatted: false}
  await api.patch('lessons/10', {body: plan.lesson.body})
  const after = await api.get('lessons/10?depth=0')
  verifyLesson(after, 4, plan)
  if (!isDeepStrictEqual(after.body, plan.lesson.body)) throw new Error('READBACK_MISMATCH')
  return {writes: 1, formatted: true}
}

export async function connectFormatter(plan, credentials, fetcher = fetch) {
  let token
  const request = async (path, method, data) => {
    const login = method === 'POST' && path === 'users/login' && !token
    const read = method === 'GET' && ['courses/4?depth=0', 'lessons/10?depth=0', 'lessons?where[course][equals]=4&depth=0&limit=2'].includes(path)
    const patch = method === 'PATCH' && path === 'lessons/10' && token && isDeepStrictEqual(data, {body: plan.lesson.body})
    if (!login && !read && !patch) throw new Error('REQUEST_BLOCKED')
    const response = await fetcher(`${ORIGIN}/admin/api/${path}`, {method, redirect: 'error', signal: AbortSignal.timeout(45000),
      headers: {Origin: ORIGIN, 'Content-Type': 'application/json', ...(token ? {Authorization: `JWT ${token}`} : {})},
      ...(data ? {body: JSON.stringify(data)} : {})})
    if (!response.ok) throw new Error(`REST_${response.status}`)
    const result = await response.json()
    return result.doc ?? result
  }
  const login = await request('users/login', 'POST', credentials)
  assertAdmin(login.user)
  if (!login.token || typeof login.token !== 'string') throw new Error('MISSING_TOKEN')
  token = login.token
  return {get: path => request(path, 'GET'), patch: (path, data) => request(path, 'PATCH', data)}
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length !== 1 || !['--apply', '--verify'].includes(args[0])) throw new Error('USE_APPLY_OR_VERIFY')
  const hosting = hostingProof()
  const plan = makePlan(readFileSync(new URL('./content/chronic-dehydration-1/course1-units.md', import.meta.url)))
  const values = parseEnv(readFileSync('/srv/ops/secrets/portal-staging-admin-qa.env', 'utf8'))
  const api = await connectFormatter(plan, {email: values.STAGING_ADMIN_QA_EMAIL, password: values.STAGING_ADMIN_QA_PASSWORD})
  const lockPath = '/srv/codex/staging.lock'
  let fd, owned
  try {
    if (args[0] === '--apply') { fd = openSync(lockPath, 'wx', 0o600); owned = fstatSync(fd) }
    console.log(JSON.stringify({hosting, ...await formatSample(api, plan, {verifyOnly: args[0] === '--verify'})}))
  } finally {
    if (fd !== undefined) {
      const current = lstatSync(lockPath)
      if (current.dev === owned.dev && current.ino === owned.ino) unlinkSync(lockPath)
      closeSync(fd)
    }
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(() => {console.error('FORMAT_SAMPLE_FAILED'); process.exitCode = 1})
