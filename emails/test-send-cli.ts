import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { renderEnrollmentConfirmation } from './enrollment-confirmation.ts'
import { emailPattern } from './config.ts'
import { enrollmentConfirmationCourseSlug, enrollmentConfirmationSenderName, enrollmentConfirmationTemplateKey, enrollmentConfirmationType, readEmailPolicy } from './policy.ts'
import { testSendProvider, readTestSendConfig } from './test-send.ts'
import type { EmailProvider } from './provider.ts'

type CliEnv = Record<string, string | undefined>

export type CliArgs = {to?: string; courseId?: number; origin?: string; renderOnly: boolean}

export function parseTestSendArgs(argv: string[]): CliArgs {
  const args: CliArgs = {renderOnly: false}
  const seen = new Set<string>()
  for (let i = 0; i < argv.length; i++) {
    if (seen.has(argv[i])) throw new Error('Duplicate arguments are not allowed')
    seen.add(argv[i])
    const arg = argv[i]
    if (arg === '--render-only') { args.renderOnly = true; continue }
    const next = argv[i + 1]
    if (arg === '--to' && next && !next.startsWith('--')) { args.to = next.trim(); i++; continue }
    if (arg === '--course-id' && next) {
      const value = Number(next)
      if (!Number.isSafeInteger(value) || value < 1) throw new Error('--course-id must be a positive integer')
      args.courseId = value; i++; continue
    }
    if (arg === '--origin' && next && !next.startsWith('--')) { args.origin = next.trim(); i++; continue }
    throw new Error('Unknown or incomplete argument')
  }
  return args
}

async function resolveCourseId(courseId: number | undefined, env: CliEnv): Promise<number> {
  const url = env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required to verify the approved course')
  const pool = new pg.Pool({connectionString: url, connectionTimeoutMillis: 5000})
  try {
    const {rows} = await pool.query('SELECT id FROM courses WHERE slug=$1 LIMIT 1', [enrollmentConfirmationCourseSlug])
    if (!rows[0]) throw new Error('Approved course was not found')
    const resolved = Number(rows[0].id)
    if (courseId !== undefined && courseId !== resolved) throw new Error('Course ID does not match the approved course')
    return resolved
  } finally {
    await pool.end()
  }
}

export function approvedTestOrigin(env: CliEnv, override?: string): URL {
  const raw = override || env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL || ''
  const url = new URL(raw.replace(/\/+$/, ''))
  if (!['http:', 'https:'].includes(url.protocol) || url.href !== url.origin + '/') {
    throw new Error('--origin or SERVER_URL must be an origin')
  }
  return url
}

export async function runTestSendCli(options: {
  argv: string[]
  env?: CliEnv
  provider?: EmailProvider
  resolveCourse?: (id: number | undefined, env: CliEnv) => Promise<number>
}): Promise<{exitCode: number; output: Record<string, unknown>}> {
  const env = options.env ?? process.env
  try {
    const args = parseTestSendArgs(options.argv)
    const policy = readEmailPolicy(env)
    if (!policy.allowedTypes.includes(enrollmentConfirmationType) || !policy.enrollmentCutoff) throw new Error('The approved email type and cutoff are required')
    if (!args.renderOnly) {
      const test = readTestSendConfig(env)
      if (env.EMAIL_SENDING_ENABLED !== 'false' || !test.enabled || test.extraRecipients.length !== 1) throw new Error('Test sending requires general sending disabled and one allowlisted recipient')
      if (!args.to || !emailPattern.test(args.to) || args.to.toLowerCase() !== test.extraRecipients[0]) throw new Error('Recipient is not the single allowlisted address')
    }
    const origin = approvedTestOrigin(env, args.origin)
    const courseId = args.renderOnly && args.courseId ? args.courseId : await (options.resolveCourse ?? resolveCourseId)(args.courseId, env)
    const rendered = renderEnrollmentConfirmation({firstName: '', origin: origin.origin, courseId})
    if (args.renderOnly) {
      return {exitCode: 0, output: {subject: rendered.subject, html: rendered.html, text: rendered.text, courseId, senderName: enrollmentConfirmationSenderName}}
    }
    if (!args.to || !emailPattern.test(args.to)) throw new Error('--to must be one allowlisted email address')
    const testConfig = readTestSendConfig(env)
    const recipient = args.to.toLowerCase()
    if (!testConfig.extraRecipients.includes(recipient)) throw new Error('--to must be listed in EMAIL_TEST_RECIPIENTS')
    const provider = options.provider ?? testSendProvider(env)
    const result = await provider.send({
      ...rendered,
      to: {email: recipient, name: 'Synthetic test'},
      unsubscribeUrl: new URL('/emails/unsubscribe', origin).href,
      tags: ['email-test', 'course-' + courseId, enrollmentConfirmationTemplateKey],
      idempotencyKey: randomUUID(), templateKey: enrollmentConfirmationTemplateKey,
      senderName: enrollmentConfirmationSenderName,
      emailPolicy: {type: enrollmentConfirmationType, courseSlug: enrollmentConfirmationCourseSlug,
        templateKey: enrollmentConfirmationTemplateKey, test: true, render: {firstName: '', courseId}},
    })
    if (!result.ok) return {exitCode: 1, output: {status: 'failed', code: result.code, outcome: result.outcome}}
    return {exitCode: 0, output: {status: provider.dryRun ? 'simulated' : 'sent'}}
  } catch {
    return {exitCode: 1, output: {status: 'error', code: 'test_send_configuration_or_delivery_error'}}
  }
}

if (import.meta.main) {
  const result = await runTestSendCli({argv: process.argv.slice(2)})
  console.log(JSON.stringify(result.output))
  process.exitCode = result.exitCode
}
