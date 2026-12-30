import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// SERVER_URL is the production origin. NEXT_PUBLIC_SERVER_URL is only a fallback in readEmailConfig.
const aliases = {NEXT_PUBLIC_SERVER_URL: 'SERVER_URL'}

// Truly static, non-flag Blueprint entries that are not read by config readers.
// These may keep a hard-coded value/fromDatabase because they are runtime pins or
// infrastructure wiring, not dashboard-managed feature flags or config. Do not add
// BREVO_SYNC_ENABLED, BREVO_EVENT_LISTS, GROW_ENABLED, or any other flag/config a
// reader actually reads.
const staticAllowlist = new Set([
  'APP_ENV',
  'BACKUP_R2_PREFIX',
  'DATABASE_URL',
  'NEXT_TELEMETRY_DISABLED',
  'NODE_ENV',
  'NODE_VERSION',
])

export function envKeysReadIn(source) {
  return [...new Set([...source.matchAll(/\benv\.([A-Z][A-Z0-9_]*)\b/g)].map(match => match[1]))].sort()
}

export function requiredBlueprintKeys(keys, resolve = aliases) {
  return [...new Set(keys.map(key => resolve[key] || key))].sort()
}

export function parseBlueprintEnv(yaml) {
  const services = []
  let service
  let current
  let inEnvVars = false
  const finishVar = () => {
    if (!current || !service) return
    service.envVars.push(current)
    current = undefined
  }
  const finishService = () => {
    finishVar()
    if (service) services.push(service)
    service = undefined
    inEnvVars = false
  }

  for (const line of yaml.split(/\n/)) {
    if (/^  - type:/.test(line)) {
      finishService()
      service = {type: unquote(line.split(':').slice(1).join(':')), name: '', envVars: []}
      continue
    }
    if (!service) continue
    if (!inEnvVars && /^    name:/.test(line)) {
      service.name = unquote(line.split(':').slice(1).join(':'))
      continue
    }
    if (/^    envVars:\s*$/.test(line)) {
      inEnvVars = true
      continue
    }
    if (inEnvVars && /^      - key:/.test(line)) {
      finishVar()
      current = {key: unquote(line.split(':').slice(1).join(':')), syncFalse: false, fromDatabase: false, hasValue: false}
      continue
    }
    if (current && /^        sync:\s*false\s*$/.test(line)) {
      current.syncFalse = true
      continue
    }
    if (current && /^        value:/.test(line)) {
      current.hasValue = true
      continue
    }
    if (current && /^        fromDatabase:/.test(line)) {
      current.fromDatabase = true
      continue
    }
    if (inEnvVars && (/^[a-zA-Z]/.test(line) || /^  - type:/.test(line))) {
      finishService()
    }
  }
  finishService()
  return services
}

function unquote(value) {
  return value.trim().replace(/^["']|["']$/g, '')
}

function keysOf(services, name) {
  const service = services.find(item => item.name === name)
  assert.ok(service, `Blueprint is missing service ${name}`)
  return new Map(service.envVars.map(item => [item.key, item]))
}

function readReader(file) {
  return requiredBlueprintKeys(envKeysReadIn(readFileSync(join(root, file), 'utf8')))
}

// Config readers and the Blueprint services that use them. The outbox worker calls
// readEmailConfig (run-worker.ts). Web does not call readEmailConfig itself, but its
// admin preview calls senderSettings and its unsubscribe route calls linkSecret from
// the same emails/config.ts, so both services need the file's keys: do not derive
// these services by searching only for readEmailConfig, which would miss web. Web and
// outbox both use the Grow and integrations readers (webhook routes / run-worker.ts).
const readers = [
  {file: 'emails/brevo-webhook-config.ts', name: 'readBrevoWebhookConfig', services: ['tdspace']},
  {file: 'emails/config.ts', name: 'readEmailConfig', services: ['tdspace', 'tdspace-outbox']},
  {file: 'grow/config.ts', name: 'readGrowConfig', services: ['tdspace', 'tdspace-outbox']},
  {file: 'integrations/config.ts', name: 'readIntegrations', services: ['tdspace', 'tdspace-outbox']},
].map(reader => ({...reader, keys: readReader(reader.file)}))

const blueprint = parseBlueprintEnv(readFileSync(join(root, 'render.production.yaml'), 'utf8'))

export function findBlueprintParityIssues(services, configReaders = readers, allowlist = staticAllowlist) {
  const issues = []
  const requiredByService = new Map()
  for (const reader of configReaders) {
    for (const serviceName of reader.services) {
      const required = requiredByService.get(serviceName) || new Map()
      for (const key of reader.keys) {
        const owners = required.get(key) || []
        owners.push(reader.name)
        required.set(key, owners)
      }
      requiredByService.set(serviceName, required)
    }
  }

  for (const [serviceName, required] of requiredByService) {
    const service = services.find(item => item.name === serviceName)
    if (!service) {
      issues.push(`${serviceName}: missing service`)
      continue
    }
    const vars = new Map(service.envVars.map(item => [item.key, item]))
    for (const [key, owners] of required) {
      const entry = vars.get(key)
      const ownerLabel = owners.join(', ')
      if (!entry) issues.push(`${serviceName}:${key} missing (read by ${ownerLabel})`)
      else if (!entry.syncFalse) issues.push(`${serviceName}:${key} must be sync: false (read by ${ownerLabel})`)
    }
  }

  for (const service of services) {
    for (const item of service.envVars) {
      if (item.syncFalse || item.fromDatabase) continue
      if (!item.hasValue) continue
      if (allowlist.has(item.key)) continue
      issues.push(`${service.name}:${item.key} has a hard-coded value but is not in the static allowlist`)
    }
  }
  return issues
}

test('config readers expose the expected env keys', () => {
  const byName = Object.fromEntries(readers.map(reader => [reader.name, reader.keys]))
  assert.deepEqual(byName.readEmailConfig, [
    'BREVO_API_KEY',
    'EMAIL_ALLOWLIST',
    'EMAIL_FROM_ADDRESS',
    'EMAIL_FROM_NAME',
    'EMAIL_LINK_SECRET',
    'EMAIL_MASA_ENABLED',
    'EMAIL_PROVIDER',
    'EMAIL_REPLY_TO',
    'EMAIL_SENDING_ENABLED',
    'SERVER_URL',
  ])
  assert.deepEqual(byName.readGrowConfig, ['GROW_API_BASE', 'GROW_ENABLED', 'GROW_PAGE_CODE', 'GROW_USER_ID'])
  assert.deepEqual(byName.readIntegrations, [
    'BREVO_API_KEY',
    'BREVO_EVENT_LISTS',
    'BREVO_SYNC_ENABLED',
    'WEBHOOK_SECRET',
  ])
})

test('every env key read by web/outbox config readers is sync: false on the services that run the reader', () => {
  assert.deepEqual(findBlueprintParityIssues(blueprint), [])
})

test('the backup cron is not required to list config-reader variables', () => {
  const backup = keysOf(blueprint, 'tdspace-postgres-backup')
  const requiredKeys = new Set(readers.flatMap(reader => reader.keys))
  for (const key of requiredKeys) {
    if (key === 'SERVER_URL') continue
    assert.equal(backup.has(key), false, `${key} should not be required on the backup cron`)
  }
})

test('a missing or hard-coded reader variable fails parity, while static pins are allowlisted', () => {
  const broken = parseBlueprintEnv(`
services:
  - type: web
    name: tdspace
    envVars:
      - key: SERVER_URL
        sync: false
      - key: GROW_ENABLED
        value: "false"
      - key: NODE_ENV
        value: production
  - type: cron
    name: tdspace-outbox
    envVars:
      - key: SERVER_URL
        sync: false
      - key: BREVO_SYNC_ENABLED
        value: "false"
`)
  const issues = findBlueprintParityIssues(broken)
  assert.ok(issues.some(issue => issue.includes('tdspace:GROW_ENABLED must be sync: false')))
  assert.ok(issues.some(issue => issue.includes('tdspace-outbox:BREVO_SYNC_ENABLED must be sync: false')))
  assert.ok(issues.some(issue => issue.includes('tdspace:WEBHOOK_SECRET missing')))
  assert.ok(issues.some(issue => issue.includes('tdspace:EMAIL_FROM_ADDRESS missing')))
  assert.ok(issues.some(issue => issue.includes('tdspace-outbox:EMAIL_SENDING_ENABLED missing')))
  assert.equal(issues.some(issue => issue.includes('NODE_ENV')), false)
})

test('omitting a web email key fails parity on tdspace', () => {
  // Web's admin preview calls senderSettings (EMAIL_FROM_ADDRESS, EMAIL_FROM_NAME,
  // EMAIL_REPLY_TO) and its unsubscribe route calls linkSecret (EMAIL_LINK_SECRET).
  const webEmailKeys = ['EMAIL_LINK_SECRET', 'EMAIL_FROM_ADDRESS', 'EMAIL_FROM_NAME', 'EMAIL_REPLY_TO']
  for (const omitted of webEmailKeys) {
    const listed = webEmailKeys.filter(key => key !== omitted)
      .map(key => `      - key: ${key}\n        sync: false`)
      .join('\n')
    const broken = parseBlueprintEnv(`
services:
  - type: web
    name: tdspace
    envVars:
${listed}
`)
    const issues = findBlueprintParityIssues(broken)
    assert.ok(issues.includes(`tdspace:${omitted} missing (read by readEmailConfig)`),
      `${omitted} must be required on web`)
  }
})
