// Default: read-only database diff plus code proposals. All writes require explicit flags.
import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import pg from 'pg'
import {fail, formatError} from './errors.mjs'
import {canonicalJson, formatPlan, normalizeInput, normalizeOptions, parseLessonMap, verifySavedPlan} from './planner.mjs'
import {dbApply, dbDryRun} from './db.mjs'
import {applyReplacements, formatCodeReport, isCodeSourceAllowed, planCodeChanges, CODE_SOURCE_ALLOWLIST} from './code-plan.mjs'
import {buildPatch} from './diff.mjs'
import {buildStandalone, readModuleSources, writeStandalone} from './standalone.mjs'

const BOOLEAN_FLAGS = new Set(['help', 'db', 'db-only', 'code-only', 'require-survey', 'link-lessons', 'apply'])
const VALUE_FLAGS = new Set(['start', 'time', 'intro', 'emit-code-patch', 'save-plan', 'confirm', 'plan', 'lesson-map', 'emit-standalone'])
const REQUIRED_SOURCES = new Set(['emails/masa-cycle2.ts', 'surveys/masa-cycle2.ts', 'emails/schedule.ts', 'landing/site.ts'])

export const HELP = `N1 cycle-2 reschedule (masa-banishima), Asia/Jerusalem
Default: read-only DB diff AND code proposals; no files written.
  node scripts/reschedule-cycle2/cli.mjs --start YYYY-MM-DD --time HH:MM --intro 'YYYY-MM-DD HH:MM'
  ... --db-only                         database only (Render)
  ... --code-only                       code only, no database
  ... --emit-code-patch DIR              code only; write a reviewable patch under DIR
  ... --save-plan FILE                   save the database plan explicitly
  ... --require-survey                   opt in to #173 (never enables surveys)
  ... --link-lessons --lesson-map 'day-1:ID,...'   opt in to #172; explicit verified ids
Future approved apply (repeat the saved opt-in flags, if any):
  RESCHEDULE_ALLOW_APPLY=yes node scripts/reschedule-cycle2/cli.mjs --apply --confirm=HASH --plan=FILE
Standalone Render emitter (Node + pg, no TS imports):
  node scripts/reschedule-cycle2/cli.mjs --emit-standalone FILE
Apply needs Chief/Aharon approval. It locks and compares the complete old snapshot.
Never rewrites body/title/status/trigger, survey enabled flags or landing copy.
Excluded course ids: 17530, 17532. No email sends, deploy, merge or service env changes.
`

export function parseArgs(argv) {
  const args = {_: []}
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (!token.startsWith('--')) fail('UNKNOWN_FLAG')
    const equals = token.indexOf('=')
    const name = equals >= 0 ? token.slice(2, equals) : token.slice(2)
    if ((!BOOLEAN_FLAGS.has(name) && !VALUE_FLAGS.has(name)) || Object.hasOwn(args, name)) fail('UNKNOWN_FLAG')
    if (BOOLEAN_FLAGS.has(name)) {
      if (equals >= 0) fail('UNKNOWN_FLAG')
      args[name] = true
    } else {
      const value = equals >= 0 ? token.slice(equals + 1) : argv[++index]
      if (!value || value.startsWith('--')) fail('FLAG_VALUE_MISSING')
      args[name] = value
    }
  }
  return args
}

function inputFrom(args) {
  if (!args.start || !args.time || !args.intro) fail('INPUT_REQUIRED')
  return normalizeInput({start: args.start, time: args.time, intro: args.intro})
}

function optionsFrom(args) {
  const options = normalizeOptions({requireSurvey: args['require-survey'] === true,
    linkLessons: args['link-lessons'] === true, lessonMap: parseLessonMap(args['lesson-map'])})
  if (args['lesson-map'] && !options.linkLessons) fail('MODE_CONFLICT')
  return options
}

export async function readCodeSources(root) {
  const sources = {}
  for (const relative of CODE_SOURCE_ALLOWLIST) {
    try { sources[relative] = await readFile(path.join(root, relative), 'utf8') }
    catch { if (REQUIRED_SOURCES.has(relative)) fail('SOURCE_UNREADABLE') }
  }
  for (const entry of await readdir(path.join(root, 'tests'), {withFileTypes: true})) {
    const relative = `tests/${entry.name}`
    if (entry.isFile() && /^email.*\.mjs$/.test(entry.name) && isCodeSourceAllowed(relative)) {
      sources[relative] = await readFile(path.join(root, relative), 'utf8')
    }
  }
  // Inspect names only, then read only readiness scripts. Never follow symlinks,
  // scan dependencies/build outputs, or read environment/credential files.
  let visited = 0
  async function readiness(directory, depth = 0) {
    if (depth > 6) return
    for (const entry of await readdir(path.join(root, directory), {withFileTypes: true})) {
      if (++visited > 10000) fail('SOURCE_UNREADABLE')
      if (entry.name.startsWith('.') || /^(node_modules|coverage)$|secret|credential/i.test(entry.name)) continue
      const relative = path.posix.join(directory, entry.name)
      if (entry.isDirectory()) await readiness(relative, depth + 1)
      else if (entry.isFile() && /(?:t14|readiness).*\.mjs$/i.test(entry.name)) {
        sources[relative] = await readFile(path.join(root, relative), 'utf8')
      }
    }
  }
  await readiness('')
  return sources
}

async function openClient(deps, env) {
  if (deps.client) return {client: deps.client, close: async () => {}}
  if (!env.DATABASE_URL) fail('DB_URL_MISSING')
  const client = new pg.Client({connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 15000, query_timeout: 20000, statement_timeout: 20000, lock_timeout: 5000})
  let disconnected = false
  client.on('error', () => { disconnected = true }) // Never emit raw driver errors.
  try { await client.connect() }
  catch { await client.end().catch(() => {}); fail('DB_CONNECT_FAILED') }
  const safeClient = {query: async (...args) => {
    if (disconnected) fail('DB_QUERY_FAILED')
    const result = await client.query(...args)
    if (disconnected) fail('DB_QUERY_FAILED')
    return result
  }}
  return {client: safeClient, close: async () => { await client.end().catch(() => {}) }}
}

async function writeJson(file, value) {
  await mkdir(path.dirname(path.resolve(file)), {recursive: true})
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, {encoding: 'utf8', mode: 0o600})
}

export async function main(argv, deps = {}) {
  const log = deps.log ?? (line => console.log(line))
  const env = deps.env ?? process.env
  const now = deps.now ?? new Date()
  const root = deps.root ?? process.cwd()
  try {
    const args = parseArgs(argv)
    if (args.help) { if (Object.keys(args).length > 2) fail('MODE_CONFLICT'); log(HELP); return 0 }
    const explicitCode = Boolean(args['code-only'] || args['emit-code-patch'])
    if ((explicitCode && (args.db || args['db-only'] || args.apply)) || (args.db && args['db-only'])) fail('MODE_CONFLICT')
    if (args['emit-standalone']) {
      if (Object.keys(args).length !== 2 || deps.standalone) fail('MODE_CONFLICT')
      const sources = await readModuleSources(path.join(root, 'scripts/reschedule-cycle2'))
      await writeStandalone(args['emit-standalone'], buildStandalone(sources))
      log(`N1-STANDALONE-WRITTEN ${args['emit-standalone']}`)
      return 0
    }
    if (!args.apply && (args.plan || args.confirm)) fail('MODE_CONFLICT')
    const options = optionsFrom(args)
    if (explicitCode && (args['save-plan'] || options.linkLessons || options.requireSurvey)) fail('MODE_CONFLICT')
    if (args.apply) {
      if (!args.plan || !args.confirm) fail('APPLY_GATES')
      if (env.RESCHEDULE_ALLOW_APPLY !== 'yes') fail('APPLY_NOT_ALLOWED')
      if (args['save-plan'] || args.db || args['db-only']) fail('MODE_CONFLICT')
      let saved
      try { saved = JSON.parse(await readFile(args.plan, 'utf8')) } catch { fail('PLAN_INVALID') }
      const plan = verifySavedPlan(saved, {confirm: args.confirm, now})
      if (canonicalJson(options) !== canonicalJson(plan.options)) fail('PLAN_INPUT_MISMATCH')
      if (args.start || args.time || args.intro) {
        if (canonicalJson(inputFrom(args)) !== canonicalJson(plan.input)) fail('PLAN_INPUT_MISMATCH')
      }
      const {client, close} = await openClient(deps, env)
      try {
        const result = await dbApply({client, plan, confirm: args.confirm, allowApply: env.RESCHEDULE_ALLOW_APPLY, now})
        log(`N1-APPLY-DONE hash=${result.hash} updated=${result.updated} noOp=${result.noOp}`)
      } finally { await close() }
      return 0
    }
    const input = inputFrom(args)
    // Prepare source report before opening the DB, so source errors cannot leave a transaction open.
    const sources = args['db-only'] ? null : (deps.sources ?? await readCodeSources(root))
    const report = sources ? planCodeChanges({sources, input}) : null
    if (explicitCode) {
      for (const line of formatCodeReport(report)) log(line)
      if (args['emit-code-patch']) {
        const files = report.files.filter(file => file.replacements.length).map(file => ({path: file.path,
          oldText: sources[file.path], newText: applyReplacements(sources[file.path], file.replacements)}))
        const directory = path.resolve(args['emit-code-patch'])
        await mkdir(directory, {recursive: true})
        const file = path.join(directory, 'reschedule-cycle2.patch')
        await writeFile(file, buildPatch(files), 'utf8')
        log(`N1-PATCH-WRITTEN ${file}`)
      }
      return 0
    }
    const {client, close} = await openClient(deps, env)
    try {
      const {plan, doneLine} = await dbDryRun({client, input, options})
      for (const line of formatPlan(plan)) log(line)
      if (report) for (const line of formatCodeReport(report)) log(line)
      if (args['save-plan']) { await writeJson(args['save-plan'], plan); log(`N1-PLAN-SAVED ${args['save-plan']}`) }
      log(doneLine)
      return plan.blocked ? 2 : 0
    } finally { await close() }
  } catch (error) { log(formatError(error)); return 1 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2))
}
