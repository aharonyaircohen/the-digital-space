import {readFileSync, readdirSync, openSync, fstatSync, lstatSync, closeSync, unlinkSync} from 'node:fs'
import {parseEnv, isDeepStrictEqual} from 'node:util'
import {fileURLToPath} from 'node:url'
import {makePlan, textBody, requireSafeId, sha256} from './chronic-dehydration-plan.mjs'
import {makeFullCoursePlan, importFullCourse, COURSE_ID, LEGACY_LESSON_ID, ORIGIN, FIXTURE_FILES} from './chronic-dehydration-full-plan.mjs'
import {hostingProof, assertAdmin} from './chronic-dehydration-import.mjs'

const FIXTURE_DIR = new URL('./content/chronic-dehydration-1/lessons/', import.meta.url)
const LEGACY_SOURCE = new URL('./content/chronic-dehydration-1/course1-units.md', import.meta.url)

export function verifyFixtures(fixtures, manifest) {
  if (!isDeepStrictEqual(Object.keys(fixtures).sort(), [...FIXTURE_FILES].sort()) ||
      !isDeepStrictEqual(Object.keys(manifest.files ?? {}).sort(), [...FIXTURE_FILES].sort()) ||
      FIXTURE_FILES.some(name => sha256(fixtures[name]) !== manifest.files[name])) throw new Error('SOURCE_HASH_MISMATCH')
}

export function loadPlan() {
  const fixtures = {}
  for (const name of readdirSync(FIXTURE_DIR)) {
    if (name.endsWith('.md')) fixtures[name] = readFileSync(new URL(name, FIXTURE_DIR), 'utf8')
  }
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', FIXTURE_DIR), 'utf8'))
  verifyFixtures(fixtures, manifest)
  const legacy = makePlan(readFileSync(LEGACY_SOURCE))
  return makeFullCoursePlan(fixtures, {body: legacy.lesson.body, textBody: textBody(legacy.lessonText)})
}

// Only exact planned reads and mutations are possible. No autosave, enrollment,
// progress, user, email or protected-course request can be expressed here.
export async function connectFull(plan, credentials, {publish = false, fetcher = fetch} = {}) {
  let token
  const knownLessons = new Map([[LEGACY_LESSON_ID, plan.units[1]]])
  const acceptsLessonPatch = (unit, data) => {
    if (!data || !Object.keys(data).length) return false
    if (publish && isDeepStrictEqual(data, {state: 'published'})) return true
    const allowed = {title: unit.title, youtubeUrl: unit.youtubeUrl, body: unit.body}
    return Object.entries(data).every(([key, value]) => Object.hasOwn(allowed, key) && isDeepStrictEqual(value, allowed[key]))
  }
  const request = async (path, method, data) => {
    const login = path === 'users/login' && method === 'POST' && !token
    const read = method === 'GET' && !path.includes('#') && (
      path === 'courses?where[slug][in]=chronic-dehydration,chronic-dehydration-1&depth=0&limit=2' ||
      path === `lessons?where[course][equals]=${COURSE_ID}&depth=0&limit=50` ||
      path === `courses/${COURSE_ID}?depth=0`)
    const createLesson = path === 'lessons' && method === 'POST' && token &&
      plan.units.some(unit => isDeepStrictEqual(data, {
        title: unit.title, state: 'draft', position: unit.position,
        youtubeUrl: unit.youtubeUrl, body: unit.body, course: COURSE_ID,
      }))
    const patchCourse = path === `courses/${COURSE_ID}` && method === 'PATCH' && token &&
      (isDeepStrictEqual(data, {format: 'video'}) || (publish && isDeepStrictEqual(data, {state: 'published'})))
    const lesson = /^lessons\/([1-9]\d*)$/.exec(path)
    const patchLesson = lesson && method === 'PATCH' && token && knownLessons.has(Number(lesson[1])) &&
      acceptsLessonPatch(knownLessons.get(Number(lesson[1])), data)
    if (!login && !read && !createLesson && !patchCourse && !patchLesson) throw new Error('REQUEST_BLOCKED')
    const url = new URL(`${ORIGIN}/admin/api/${path}`)
    if (url.origin !== ORIGIN || !url.pathname.startsWith('/admin/api/')) throw new Error('ORIGIN_BLOCKED')
    const response = await fetcher(url, {method, redirect: 'error', signal: AbortSignal.timeout(45000),
      headers: {Origin: ORIGIN, 'Content-Type': 'application/json',
        ...(token ? {Authorization: `JWT ${token}`} : {})},
      ...(data ? {body: JSON.stringify(data)} : {})})
    if (!response.ok) throw new Error(`REST_${response.status}`)
    const result = await response.json()
    const doc = login ? result : result.doc ?? result
    if (login) {
      assertAdmin(doc.user)
      if (typeof result.token !== 'string' || !result.token) throw new Error('MISSING_TOKEN')
      token = result.token
    } else if (method === 'GET' && Array.isArray(doc?.docs)) {
      for (const item of doc.docs) {
        const relation = typeof item?.course === 'object' ? item.course?.id : item?.course
        if (relation === COURSE_ID) {
          requireSafeId(item.id)
          const unit = item.id === LEGACY_LESSON_ID ? plan.units[1] : plan.units.find(unit =>
            unit.position === item.position && unit.title === item.title)
          if (unit) knownLessons.set(item.id, unit)
        }
      }
    } else if (createLesson) {
      requireSafeId(doc.id)
      const unit = plan.units.find(unit => isDeepStrictEqual(data.body, unit.body) && data.title === unit.title)
      knownLessons.set(doc.id, unit)
    }
    return doc
  }
  await request('users/login', 'POST', credentials)
  return {
    get: path => request(path, 'GET'),
    post: (path, data) => request(path, 'POST', data),
    patch: (path, data) => request(path, 'PATCH', data),
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length !== 1 || !['--apply', '--verify', '--publish'].includes(args[0])) {
    throw new Error('USE_APPLY_VERIFY_OR_PUBLISH')
  }
  const mode = args[0]
  const plan = loadPlan()
  const hosting = hostingProof()
  const values = parseEnv(readFileSync('/srv/ops/secrets/portal-staging-admin-qa.env', 'utf8'))
  if (!values.STAGING_ADMIN_QA_EMAIL || !values.STAGING_ADMIN_QA_PASSWORD) throw new Error('ADMIN_CREDENTIALS')
  const api = await connectFull(plan, {email: values.STAGING_ADMIN_QA_EMAIL, password: values.STAGING_ADMIN_QA_PASSWORD},
    {publish: mode === '--publish'})
  const lockPath = '/srv/codex/staging.lock'
  let lock
  let owned
  try {
    if (mode !== '--verify') {
      lock = openSync(lockPath, 'wx', 0o600)
      owned = fstatSync(lock)
    }
    const result = await importFullCourse(api, plan, {verifyOnly: mode === '--verify', publish: mode === '--publish'})
    // Independent read-back: a successful operation must leave a zero-write plan.
    const verified = await importFullCourse(api, plan, {verifyOnly: true})
    if (verified.writes !== 0) throw new Error('READBACK_MISMATCH')
    console.log(JSON.stringify({...result, verified: true, hosting}))
  } finally {
    if (lock !== undefined) {
      const current = lstatSync(lockPath)
      if (current.dev === owned.dev && current.ino === owned.ino) unlinkSync(lockPath)
      closeSync(lock)
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(() => {console.error('CHRONIC_DEHYDRATION_FULL_IMPORT_FAILED'); process.exitCode = 1})
}
