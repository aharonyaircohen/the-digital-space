import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync, readdirSync, statSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, sep} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {APIError} from 'payload'
import {INTEREST_PLACEHOLDER_VALUES, interestCopy} from '../landing/interest-copy.ts'
import {INTEREST_HONEYPOT_FIELD, INTEREST_NAME_MAX, parseInterestForm} from '../landing/interest-parse.ts'
import {INTEREST_RATE_LIMIT, isInterestRateLimited} from '../landing/interest-rate.ts'
import {
  INTEREST_SOURCE,
  findInterestCourse,
  interestFooterSafety,
  interestPagePath,
  interestSubmitPath,
  isInterestFormOpen,
  submitInterest,
} from '../landing/interest.ts'
import {
  COURSE_INTEREST_COLUMNS,
  buildCourseInterestCsv,
  interestEndpoints,
  requireCourseInterestAdmin,
} from '../landing/interest-endpoints.ts'
import {marketingOptInVersionS8, marketingOptInWordingS8} from '../landing/marketing-opt-in.ts'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

function parse(fields) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return parseInterestForm(data)
}

function fakePool({open = true, attempts = 0, courseId = 42} = {}) {
  const calls = []
  const client = {
    async query(text, params) {
      const sql = String(text)
      calls.push({sql, params})
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return {rows: []}
      if (sql.includes('pg_advisory_xact_lock')) return {rows: []}
      if (sql.includes('FROM course_interest_attempts')) return {rows: [{count: String(attempts)}]}
      if (sql.includes('FROM courses')) return {rows: open ? [{id: courseId}] : []}
      if (sql.includes('INSERT INTO course_interest_attempts')) return {rows: []}
      throw new Error('unexpected SQL: ' + sql)
    },
    release() {
      calls.push({sql: 'RELEASE'})
    },
  }
  return {
    calls,
    connects: 0,
    async connect() {
      this.connects += 1
      return client
    },
  }
}

function fakeCreate() {
  const calls = []
  return {
    calls,
    async create(args) {
      calls.push(args)
      return {id: calls.length, ...args.data}
    },
  }
}

function input(overrides = {}) {
  return {
    name: 'דנה בדיקה',
    email: 'dana@example.invalid',
    phone: '+972500000000',
    marketingOptIn: true,
    honeypot: '',
    slug: 'water',
    ip: '203.0.113.10',
    ...overrides,
  }
}

function deps(pool, create) {
  return {
    pool,
    create: create.create,
    now: () => new Date('2026-12-02T10:00:00.000Z'),
  }
}

function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const require = createRequire(import.meta.url)

const moduleUrl = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')

function replaceSpecifier(source, specifier, url) {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(['"])${escaped}\\1`, 'g')
  assert.ok(source.match(pattern), `source should still import ${specifier}`)
  return source.replace(pattern, `'${url}'`)
}

// Payload is the only real dependency replaced here; the page/route code and the
// landing modules stay real. `state` is read back through the stub's namespace.
function interestPayloadStub() {
  return moduleUrl(`
export const state = {docs: [], createCalls: [], migrated: false}
export async function getPayload() {
  return {
    db: {pool: {query: async () => ({rows:state.migrated?[{id:31}]:[]})}},
    find: async () => ({docs: state.docs}),
    create: async args => {
      state.createCalls.push(args)
      return {id: state.createCalls.length}
    },
  }
}
`)
}

// Render the real InterestPage TSX: transpile it, keep react/react-dom/server,
// and stub only next/navigation, payload, @payload-config and the client theme control.
async function loadInterestPage() {
  const ts = await import('typescript')
  const reactUrl = pathToFileURL(require.resolve('react')).href
  const jsxRuntimeUrl = pathToFileURL(require.resolve('react/jsx-runtime')).href
  const reactDomServer = await import(pathToFileURL(require.resolve('react-dom/server')).href)
  const renderToStaticMarkup = reactDomServer.renderToStaticMarkup ?? reactDomServer.default.renderToStaticMarkup
  assert.equal(typeof renderToStaticMarkup, 'function', 'react-dom/server should expose renderToStaticMarkup')
  const payloadUrl = interestPayloadStub()
  let source = read('../app/(landing)/courses/[slug]/interest/page.tsx')
  for (const [specifier, url] of [
    ['next/navigation', moduleUrl('export function notFound() { throw new Error("NEXT_NOT_FOUND") } export function redirect(url) { throw new Error("NEXT_REDIRECT:"+url) }')],
    ['react', reactUrl],
    ['payload', payloadUrl],
    ['@payload-config', moduleUrl('export default {}')],
    ['../../../../../landing/interest-copy', new URL('../landing/interest-copy.ts', import.meta.url).href],
    ['../../../../../landing/interest', new URL('../landing/interest.ts', import.meta.url).href],
    ['../../../../../landing/interest-parse', new URL('../landing/interest-parse.ts', import.meta.url).href],
    ['../../../../../landing/marketing-opt-in', new URL('../landing/marketing-opt-in.ts', import.meta.url).href],
    ['../../../../../site/seo', new URL('../site/seo.ts', import.meta.url).href],
    ['../../../../../landing/site', new URL('../landing/site.ts', import.meta.url).href],
  ]) source = replaceSpecifier(source, specifier, url)
  const js = ts.transpileModule(source, {
    fileName: 'interest-page.tsx',
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText
  const withRuntime = js.replace(/(['"])react\/jsx-runtime\1/g, `'${jsxRuntimeUrl}'`)
  assert.notEqual(withRuntime, js, 'transpiled JSX should import react/jsx-runtime')
  return {
    page: await import(moduleUrl(withRuntime)),
    payload: await import(payloadUrl),
    render: element => renderToStaticMarkup(element),
  }
}

async function loadInterestSubmitRoute() {
  const ts = await import('typescript')
  const payloadUrl = interestPayloadStub()
  let source = read('../app/(landing)/courses/[slug]/interest/submit/route.ts')
  for (const [specifier, url] of [
    ['payload', payloadUrl],
    ['@payload-config', moduleUrl('export default {}')],
    ['../../../../../../landing/coupon-rate', new URL('../landing/coupon-rate.ts', import.meta.url).href],
    ['../../../../../../landing/interest', new URL('../landing/interest.ts', import.meta.url).href],
    ['../../../../../../landing/interest-parse', new URL('../landing/interest-parse.ts', import.meta.url).href],
  ]) source = replaceSpecifier(source, specifier, url)
  const js = ts.transpileModule(source, {
    fileName: 'interest-submit-route.ts',
    compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
  }).outputText
  return {route: await import(moduleUrl(js)), payload: await import(payloadUrl)}
}

test('interest placeholders are centralized and public page modules do not leak them', () => {
  assert.ok(INTEREST_PLACEHOLDER_VALUES.length >= 13)
  for (const value of INTEREST_PLACEHOLDER_VALUES) assert.match(value, /\[\[[^\]]*\]\]/)

  const landingRoot = fileURLToPath(new URL('../app/(landing)', import.meta.url))
  const interestPage = join(landingRoot, 'courses/[slug]/interest/page.tsx')
  for (const path of walk(landingRoot)) {
    if (!path.endsWith('.tsx') && !path.endsWith('.ts')) continue
    if (path === interestPage) continue
    assert.equal(readFileSync(path, 'utf8').includes('[['), false, `placeholder leaked in ${path}`)
  }

  for (const path of [
    '../app/(learner)/account/page.tsx',
    '../app/(learner)/login/page.tsx',
    '../app/(learner)/page.tsx',
    '../app/(learner)/_components/account-copy.ts',
  ]) {
    assert.equal(read(path).includes('[['), false, `placeholder leaked in ${path}`)
  }

  const appRoot = fileURLToPath(new URL('../app', import.meta.url))
  const interestDir = join(landingRoot, 'courses/[slug]/interest')
  const payloadDir = join(appRoot, '(payload)')
  const isInside = (path, dir) => path === dir || path.startsWith(dir + sep)
  const hasLeakedPlaceholder = source => {
    const inString = [...source.matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g)]
      .some(match => match[2].includes('[['))
    const inJsxText = [...source.matchAll(/>([^<>{}]*)</g)]
      .some(match => match[1].includes('[['))
    return inString || inJsxText
  }
  for (const path of walk(appRoot)) {
    if (!path.endsWith('.tsx') && !path.endsWith('.ts')) continue
    if (isInside(path, interestDir) || isInside(path, payloadDir)) continue
    // `[[` can also be a nested array literal (e.g. `[[key, value]]`), so only
    // placeholders in copy strings or JSX text count as leaks.
    assert.equal(hasLeakedPlaceholder(readFileSync(path, 'utf8')), false, `placeholder leaked in ${path}`)
  }

  const landingDir = fileURLToPath(new URL('../landing', import.meta.url))
  for (const name of readdirSync(landingDir)) {
    const path = join(landingDir, name)
    if (name === 'interest-copy.ts' || !name.endsWith('.ts') || !statSync(path).isFile()) continue
    assert.equal(readFileSync(path, 'utf8').includes('[['), false, `placeholder leaked in ${path}`)
  }

  const repoRoot = fileURLToPath(new URL('..', import.meta.url))
  const interestCopyFile = join(landingDir, 'interest-copy.ts')
  const allowedTest = fileURLToPath(new URL('./course-interest.test.mjs', import.meta.url))
  const importPattern = /import\s*\{[^}]*\b(?:interestCopy|INTEREST_PLACEHOLDER_VALUES)\b[^}]*\}\s*from\s*['"][^'"]*landing\/interest-copy(?:\.ts)?['"]/s
  const skippedDirs = new Set(['node_modules', '.git', '.next', 'coverage', 'dist', 'out'])
  const codeFiles = dir => readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return skippedDirs.has(name) ? [] : codeFiles(path)
    return /\.(?:tsx?|jsx?|mjs|mts|cjs|cts)$/.test(name) ? [path] : []
  })
  for (const path of codeFiles(repoRoot)) {
    if (path === interestCopyFile || path === allowedTest || isInside(path, interestDir)) continue
    assert.equal(importPattern.test(readFileSync(path, 'utf8')), false, `placeholder import leaked in ${path}`)
  }

  const page = read('../app/(landing)/courses/[slug]/interest/page.tsx')
  assert.ok(page.indexOf('notFound()') !== -1)
  assert.ok(page.indexOf('notFound()') < page.indexOf('<form'))
})

test('the committed import map imports and exports CourseInterestExportLink for course-interest', () => {
  const source = read('../app/(payload)/admin/importMap.js')
  const name = 'CourseInterestExportLink'
  const specifier = '../../../app/(payload)/admin/_components/course-interest'
  const key = `"./app/(payload)/admin/_components/course-interest#${name}":`
  const entry = source.split('\n').find(line => line.includes(key))
  assert.ok(entry, `${name} must be registered in the committed import map`)
  const localName = entry.match(/:\s*([A-Za-z0-9_$]+),?\s*$/)?.[1]
  assert.ok(localName, `${name} must map to an imported component`)
  const importLine = source.split('\n').find(line => line.startsWith(`import { ${name} as `)
    && line.endsWith(` } from '${specifier}'`))
  assert.ok(importLine, `${name} must be imported from ${specifier}`)
  const importedName = importLine.match(new RegExp(`import \\{ ${name} as ([A-Za-z0-9_$]+) \\}`))?.[1]
  assert.equal(importedName, localName, `${name} must be imported with the mapped name`)
  const component = read('../app/(payload)/admin/_components/course-interest.tsx')
  assert.match(component, new RegExp(`export function ${name}\\(`))
})

test('parseInterestForm requires a name and valid email, normalizes fields, and keeps marketing optional', () => {
  assert.deepEqual(parse({name:'  דנה   בדיקה ', email:' Dana@Example.invalid ', phone:'050-0000000'}), {
    ok: true,
    value: {
      name: 'דנה בדיקה',
      email: 'dana@example.invalid',
      phone: '+972500000000',
      marketingOptIn: false,
      honeypot: '',
    },
  })
  assert.equal(parse({name:'דנה', email:'dana@example.invalid', marketing:'on'}).value.marketingOptIn, true)

  assert.equal(parse({name:'', email:'dana@example.invalid'}).ok, false)
  assert.equal(parse({name:'דנה', email:'not-an-email'}).ok, false)
  assert.equal(parse({name:'דנה', email:''}).ok, false)
  assert.equal(parse({name:'ד'.repeat(INTEREST_NAME_MAX + 1), email:'dana@example.invalid'}).ok, false)
  assert.equal(parse({name:'דנה', email:`${'a'.repeat(150)}@example.invalid`}).ok, false)
  assert.equal(parse({name:'דנה', email:'dana@example.invalid', phone:'0'.repeat(31)}).ok, false)

  const honeypot = parse({name:'דנה', email:'dana@example.invalid', [INTEREST_HONEYPOT_FIELD]: 'https://bot.invalid'})
  assert.equal(honeypot.ok, true)
  assert.equal(honeypot.value.honeypot, 'https://bot.invalid')
})

test('findInterestCourse only returns a course when that course flag is on', async () => {
  assert.equal(isInterestFormOpen({interestFormOpen: true}), true)
  assert.equal(isInterestFormOpen({interestFormOpen: false}), false)
  assert.equal(isInterestFormOpen(null), false)
  assert.equal(interestPagePath('water'), '/courses/water/interest')
  assert.equal(interestSubmitPath('water'), '/courses/water/interest/submit')

  const calls = []
  const payload = docs => ({
    async find(args) {
      calls.push(args)
      return {docs}
    },
  })

  assert.equal(await findInterestCourse(payload([]), 'water'), null)
  assert.equal(await findInterestCourse(payload([{id: 3, interestFormOpen: false, slug: 'water', title: 'Water'}]), 'water'), null)
  const open = await findInterestCourse(payload([{id: 3, interestFormOpen: true, slug: 'water', title: 'Water'}]), 'water')
  assert.deepEqual(open, {id: 3, slug: 'water', title: 'Water'})
  assert.equal(calls.length, 3)
  assert.equal(calls[2].overrideAccess, true)
  assert.deepEqual(calls[2].where, {and: [{slug: {equals: 'water'}}, {archivedAt: {exists: false}}, {registrationPaused: {not_equals: true}}]})
})

test('a valid submit stores evidence with the S8 wording and never writes users, enrollments, emails or events', async () => {
  const pool = fakePool()
  const create = fakeCreate()
  const originalFetch = globalThis.fetch
  let fetched = 0
  globalThis.fetch = async () => {
    fetched += 1
    throw new Error('network should not be used')
  }
  let result
  try {
    result = await submitInterest(input(), deps(pool, create))
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.equal(result.status, 'stored')
  assert.equal(fetched, 0)
  assert.equal(create.calls.length, 1)
  const args = create.calls[0]
  assert.equal(args.collection, 'course-interest')
  assert.equal(args.overrideAccess, true)
  assert.deepEqual(args.data, {
    name: 'דנה בדיקה',
    email: 'dana@example.invalid',
    phone: '+972500000000',
    course: 42,
    slug: 'water',
    marketingOptIn: true,
    marketingWordingVersion: 's8',
    marketingWording: marketingOptInWordingS8,
    source: 'interest_form',
  })

  const sql = pool.calls.map(call => call.sql).join('\n')
  assert.match(sql, /INSERT INTO course_interest_attempts/)
  assert.doesNotMatch(sql, /INSERT INTO\s+(users|enrollments|email_sends|domain_events)/i)
})

test('the marketing checkbox is optional, can be ticked, and is not pre-checked in the form', () => {
  const unticked = parse({name:'דנה', email:'dana@example.invalid'})
  assert.equal(unticked.ok, true)
  assert.equal(unticked.value.marketingOptIn, false)
  const ticked = parse({name:'דנה', email:'dana@example.invalid', marketing:'on'})
  assert.equal(ticked.ok, true)
  assert.equal(ticked.value.marketingOptIn, true)

  const page = read('../app/(landing)/courses/[slug]/interest/page.tsx')
  const marketing = page.match(/<input[^>]*name="marketing"[^>]*>/)?.[0]
  assert.ok(marketing)
  assert.doesNotMatch(marketing, /\bchecked\b|\bdefaultChecked\b/)
})

test('a filled honeypot returns generic success and stores nothing', async () => {
  const pool = fakePool()
  const create = fakeCreate()
  const result = await submitInterest(input({honeypot: 'https://bot.invalid'}), deps(pool, create))
  assert.equal(result.status, 'honeypot')
  assert.equal(pool.connects, 0)
  assert.equal(create.calls.length, 0)
})

test('the rate limit blocks after the configured attempts and stores nothing further', async () => {
  assert.ok(INTEREST_RATE_LIMIT >= 5 && INTEREST_RATE_LIMIT <= 8)
  assert.equal(isInterestRateLimited(INTEREST_RATE_LIMIT - 1), false)
  assert.equal(isInterestRateLimited(INTEREST_RATE_LIMIT), true)

  const pool = fakePool({attempts: INTEREST_RATE_LIMIT})
  const create = fakeCreate()
  const result = await submitInterest(input(), deps(pool, create))
  assert.equal(result.status, 'rate_limited')
  assert.equal(create.calls.length, 0)
  assert.equal(pool.calls.some(call => call.sql.includes('INSERT INTO course_interest_attempts')), false)
})

test('a closed or unknown course is not stored', async () => {
  const create = fakeCreate()
  const closed = await submitInterest(input(), deps(fakePool({open: false}), create))
  assert.equal(closed.status, 'not_found')
  assert.equal(create.calls.length, 0)

  const unknown = await submitInterest(input({slug: 'missing'}), deps(fakePool({open: false}), create))
  assert.equal(unknown.status, 'not_found')
  assert.equal(create.calls.length, 0)
})

test('repeating the same email and course appends another evidence row and never creates a user', async () => {
  const pool = fakePool()
  const create = fakeCreate()
  assert.equal((await submitInterest(input(), deps(pool, create))).status, 'stored')
  assert.equal((await submitInterest(input(), deps(pool, create))).status, 'stored')
  assert.equal(create.calls.length, 2)
  assert.ok(create.calls.every(args => args.collection === 'course-interest'))
})

test('the approved S8 constants and footer safety line are unchanged', () => {
  assert.equal(marketingOptInVersionS8, 's8')
  assert.equal(
    marketingOptInWordingS8,
    'כן, אני רוצה לקבל מיילים על הקורס הזה ועל קורסים נוספים ומפגשים חדשים של אהרון כהן (כולל דיוור שיווקי). אפשר להסיר בכל רגע.',
  )
  assert.equal(INTEREST_SOURCE, 'interest_form')
  assert.equal(interestFooterSafety, 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.')
  assert.match(marketingOptInWordingS8, /על הקורס הזה ועל קורסים נוספים/)
  assert.equal(marketingOptInWordingS8.includes('[['), false)
  assert.equal(interestCopy.title.includes('[['), true)
})

test('the admin CSV has the requested columns and is available only to enabled admins', async () => {
  assert.deepEqual(interestEndpoints.map(endpoint => [endpoint.method, endpoint.path]), [
    ['get', '/course-interest-list'],
    ['get', '/course-interest-export'],
  ])
  assert.deepEqual([...COURSE_INTEREST_COLUMNS], [
    'Submitted at', 'Name', 'Email', 'Phone', 'Course ID', 'Marketing consent', 'Wording version', 'Source',
  ])

  const calls = []
  const pool = {
    async query(text) {
      calls.push(String(text))
      return {
        rows: [{
          id: 7,
          created_at: '2026-12-02T10:00:00.000Z',
          name: 'דנה בדיקה',
          email: 'dana@example.invalid',
          phone: '0500000000',
          slug: 'water',
          marketing_opt_in: true,
          marketing_wording_version: 's8',
          source: 'interest_form',
        }],
      }
    },
  }
  const csv = await buildCourseInterestCsv(pool)
  assert.equal(calls.length, 1)
  assert.match(calls[0], /FROM course_interest/)
  assert.match(csv, /"Submitted at","Name","Email","Phone","Course ID","Marketing consent","Wording version","Source"/)
  assert.match(csv, /"2026-12-02T10:00:00.000Z","דנה בדיקה","dana@example.invalid","0500000000","water","Yes","s8","interest_form"/)

  assert.throws(() => requireCourseInterestAdmin({user: null}), APIError)
  assert.throws(() => requireCourseInterestAdmin({user: {role: 'learner'}}), /You do not have permission to perform this action/)
  assert.throws(() => requireCourseInterestAdmin({user: {role: 'admin', disabled: true}}), /You do not have permission to perform this action/)
  assert.doesNotThrow(() => requireCourseInterestAdmin({user: {role: 'admin', disabled: false}}))
})

test('the real interest page calls notFound for a missing course or when the flag is off', async () => {
  const {page, payload} = await loadInterestPage()
  const props = {params: Promise.resolve({slug: 'water'}), searchParams: Promise.resolve({})}
  payload.state.docs = [{id: 3, interestFormOpen: false, slug: 'water', title: 'Water'}]
  await assert.rejects(() => page.default(props), /NEXT_NOT_FOUND/)
  payload.state.docs = []
  await assert.rejects(() => page.default(props), /NEXT_NOT_FOUND/)
})

test('the interest page metadata is noindex and nofollow when the flag is off', async () => {
  const {page, payload} = await loadInterestPage()
  payload.state.docs = [{id: 3, interestFormOpen: false, slug: 'water', title: 'Water'}]
  const metadata = await page.generateMetadata({params: Promise.resolve({slug: 'water'})})
  assert.deepEqual(metadata.robots, {index: false, follow: false})
  assert.deepEqual(metadata.title, {absolute: interestCopy.title})
  assert.equal(metadata.openGraph.title, interestCopy.title)
  assert.equal(metadata.twitter.title, interestCopy.title)
  assert.notEqual(metadata.openGraph.title, 'Water')
  await assert.rejects(() => page.default({params: Promise.resolve({slug: 'water'}), searchParams: Promise.resolve({})}), /NEXT_NOT_FOUND/)
})

test('the interest page metadata title is exactly the course title and stays noindex and nofollow', async () => {
  const {page, payload} = await loadInterestPage()
  const course = {id: 3, interestFormOpen: true, slug: 'water', title: 'Water'}
  payload.state.docs = [course]
  const metadata = await page.generateMetadata({params: Promise.resolve({slug: 'water'})})
  assert.deepEqual(metadata.title, {absolute: course.title})
  assert.equal(metadata.openGraph.title, course.title)
  assert.equal(metadata.twitter.title, course.title)
  assert.ok(metadata.description)
  assert.equal(new URL(metadata.alternates.canonical).pathname, '/courses/water/interest')
  assert.deepEqual(metadata.robots, {index: false, follow: false})
})

test('the real interest page renders the form when the flag is on', async () => {
  const {page, payload, render} = await loadInterestPage()
  payload.state.docs = [{id: 3, interestFormOpen: true, slug: 'water', title: 'Water'}]
  const html = render(await page.default({params: Promise.resolve({slug: 'water'}), searchParams: Promise.resolve({})}))
  const form = html.match(/<form[^>]*id="interest-form"[^>]*>/)?.[0]
  assert.ok(form)
  assert.match(form, /method="post"/)
  assert.match(form, /action="\/courses\/water\/interest\/submit"/)
  for (const name of ['name', 'email', 'phone', 'marketing', INTEREST_HONEYPOT_FIELD]) {
    assert.match(html, new RegExp(`name="${name}"`), `form should include ${name}`)
  }
  assert.ok(html.includes(marketingOptInWordingS8))
  const marketing = html.match(/<input[^>]*name="marketing"[^>]*>/)?.[0]
  assert.ok(marketing)
  assert.doesNotMatch(marketing, /\bchecked\b/)
})

test('the real submit route returns 404 and stores nothing when the flag is off or the course is missing', async () => {
  const {route, payload} = await loadInterestSubmitRoute()
  for (const docs of [
    [{id: 3, interestFormOpen: false, slug: 'water', title: 'Water'}],
    [],
  ]) {
    payload.state.docs = docs
    const form = new FormData()
    form.set('name', 'דנה בדיקה')
    form.set('email', 'dana@example.invalid')
    form.set('marketing', 'on')
    const response = await route.POST(
      new Request('http://local.invalid/courses/water/interest/submit', {method: 'POST', body: form}),
      {params: Promise.resolve({slug: 'water'})},
    )
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
  assert.equal(payload.state.createCalls.length, 0)
})

test('an unticked marketing checkbox parses false and the real submit stores false with the S8 wording and version', async () => {
  const parsed = parse({name:'דנה בדיקה', email:'dana@example.invalid', phone:'050-0000000'})
  assert.equal(parsed.ok, true)
  assert.equal(parsed.value.marketingOptIn, false)

  const pool = fakePool()
  const create = fakeCreate()
  const result = await submitInterest({...parsed.value, slug: 'water', ip: '203.0.113.10'}, deps(pool, create))
  assert.equal(result.status, 'stored')
  assert.equal(create.calls.length, 1)
  assert.equal(create.calls[0].data.marketingOptIn, false)
  assert.equal(create.calls[0].data.marketingWordingVersion, marketingOptInVersionS8)
  assert.equal(create.calls[0].data.marketingWording, marketingOptInWordingS8)
})
