import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import pg from 'pg'
import { JobError } from './job-error.ts'

const execute = promisify(execFile)

export function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(name + ' is required')
  return value
}

function connection(connectionString: string) {
  const url = new URL(connectionString)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2) {
    throw new Error('Backup database must be a PostgreSQL URL with a database name')
  }
  return url
}

async function pgCommand(name: string, url: URL, args: string[], major: number) {
  const binary = process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name
  const {stdout} = await execute(binary, ['--version'], {env: {PATH: process.env.PATH} as unknown as NodeJS.ProcessEnv})
  if (!new RegExp(`PostgreSQL\\) ${major}(?:\\.|\\s|$)`).test(stdout)) {
    throw new JobError('PG_VERSION_MISMATCH', name === 'pg_dump' ? 'dump' : 'restore')
  }
  // Pass PostgreSQL credentials in the child environment instead of command arguments.
  await execute(binary, args, {
    env: {PATH: process.env.PATH, PGCONNECT_TIMEOUT: '5', PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password), PGSSLMODE: url.searchParams.get('sslmode') || 'prefer',
      ...(url.searchParams.has('sslrootcert') ? {PGSSLROOTCERT: url.searchParams.get('sslrootcert')!} : {})} as unknown as NodeJS.ProcessEnv,
    timeout: 30 * 60 * 1000,
  })
}

async function serverMajor(client: pg.Client) {
  const {rows: [row]} = await client.query('SHOW server_version_num')
  return Math.floor(Number(row.server_version_num) / 10000)
}

export async function createDump(connectionString: string, file: string) {
  const url = connection(connectionString)
  const client = new pg.Client({connectionString, connectionTimeoutMillis:5000})
  try {
    await client.connect()
    const major = await serverMajor(client)
    await pgCommand('pg_dump', url, ['--format=custom', '--no-owner', '--no-privileges', '--file', file], major)
  } finally {
    await client.end()
  }
}

export async function restoreScratch(connectionString: string, file: string, verify?: (client: pg.Client) => Promise<void>) {
  const url = connection(connectionString)
  const control = new pg.Client({connectionString, connectionTimeoutMillis:5000})
  const scratch = 'restore_check_' + randomBytes(10).toString('hex')
  let created = false
  try {
    await control.connect()
    const major = await serverMajor(control)
    await control.query(`CREATE DATABASE "${scratch}" TEMPLATE template0`)
    created = true
    url.pathname = '/' + scratch
    await pgCommand('pg_restore', url, ['--dbname', decodeURIComponent(url.pathname.slice(1)), '--exit-on-error', '--no-owner', '--no-privileges', file], major)
    const client = new pg.Client({connectionString:url.href, connectionTimeoutMillis:5000})
    try {
      await client.connect()
      const {rows: [row]} = await client.query(`SELECT
        (SELECT count(*) FROM payload_migrations WHERE batch >= 0)::int AS migrations,
        (SELECT count(*) FROM users)::int AS users,
        (SELECT count(*) FROM courses)::int AS courses,
        (SELECT count(*) FROM enrollments)::int AS enrollments`)
      if (!row.migrations) throw new Error('Restored migration ledger is empty')
      await verify?.(client)
    } finally {
      await client.end()
    }
  } finally {
    try {
      if (created) await control.query(`DROP DATABASE "${scratch}"`)
    } finally {
      await control.end()
    }
  }
}
