import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const servicesThatReadConfig = ['tdspace', 'tdspace-outbox']
// SERVER_URL is the production origin. NEXT_PUBLIC_SERVER_URL is only a fallback in readEmailConfig.
const aliases = {NEXT_PUBLIC_SERVER_URL: 'SERVER_URL'}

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

const emailKeys = envKeysReadIn(readFileSync(join(root, 'emails/config.ts'), 'utf8'))
const growKeys = envKeysReadIn(readFileSync(join(root, 'grow/config.ts'), 'utf8'))
const required = requiredBlueprintKeys([...emailKeys, ...growKeys])
const blueprint = parseBlueprintEnv(readFileSync(join(root, 'render.production.yaml'), 'utf8'))

test('readEmailConfig and readGrowConfig env reads are listed as sync: false on the web and outbox services', () => {
  assert.deepEqual(emailKeys, [
    'BREVO_API_KEY',
    'EMAIL_ALLOWLIST',
    'EMAIL_FROM_ADDRESS',
    'EMAIL_FROM_NAME',
    'EMAIL_LINK_SECRET',
    'EMAIL_PROVIDER',
    'EMAIL_REPLY_TO',
    'EMAIL_SENDING_ENABLED',
    'NEXT_PUBLIC_SERVER_URL',
    'SERVER_URL',
  ])
  assert.deepEqual(growKeys, ['GROW_API_BASE', 'GROW_ENABLED', 'GROW_PAGE_CODE', 'GROW_USER_ID'])
  assert.deepEqual(required, [
    'BREVO_API_KEY',
    'EMAIL_ALLOWLIST',
    'EMAIL_FROM_ADDRESS',
    'EMAIL_FROM_NAME',
    'EMAIL_LINK_SECRET',
    'EMAIL_PROVIDER',
    'EMAIL_REPLY_TO',
    'EMAIL_SENDING_ENABLED',
    'GROW_API_BASE',
    'GROW_ENABLED',
    'GROW_PAGE_CODE',
    'GROW_USER_ID',
    'SERVER_URL',
  ])

  const missing = []
  for (const name of servicesThatReadConfig) {
    const vars = keysOf(blueprint, name)
    for (const key of required) {
      const entry = vars.get(key)
      if (!entry) missing.push(`${name}:${key} missing`)
      else if (!entry.syncFalse) missing.push(`${name}:${key} must be sync: false`)
    }
  }
  assert.deepEqual(missing, [])
})

test('the backup cron is not required to list email or Grow variables', () => {
  const backup = keysOf(blueprint, 'tdspace-postgres-backup')
  for (const key of required) {
    if (key === 'SERVER_URL') continue
    assert.equal(backup.has(key), false, `${key} should not be required on the backup cron`)
  }
})

test('a Blueprint that omits or hard-codes a read variable fails the check', () => {
  const broken = parseBlueprintEnv(`
services:
  - type: web
    name: tdspace
    envVars:
      - key: SERVER_URL
        sync: false
      - key: GROW_ENABLED
        value: "false"
  - type: cron
    name: tdspace-outbox
    envVars:
      - key: SERVER_URL
        sync: false
      - key: GROW_ENABLED
        sync: false
`)
  const web = keysOf(broken, 'tdspace')
  assert.equal(web.has('EMAIL_SENDING_ENABLED'), false)
  assert.equal(web.get('GROW_ENABLED')?.syncFalse, false)
  assert.equal(web.get('GROW_ENABLED')?.hasValue, true)
  assert.equal(keysOf(broken, 'tdspace-outbox').get('GROW_ENABLED')?.syncFalse, true)
})
