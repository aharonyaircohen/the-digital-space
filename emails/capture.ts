// Local/staging capture transport. No provider, no network, no logging.
// Capture settings are validated here so readEmailConfig and the server boot hook share the
// same fixed, secret-free errors. Variables are read with bracket access: these are deliberately
// not production Blueprint variables and must never be added to the production deployment.
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, open, rename, stat, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { appEnvironment } from '../staging/environment.ts'
import type { EmailProvider, OutgoingEmail, SendResult } from './provider.ts'

type Environment = Readonly<Record<string, string | undefined>>
export type CaptureConfig = { directory: string }
export type CaptureClock = () => Date
export const captureTransport = 'capture'

// Returns undefined only when EMAIL_TRANSPORT is unset or exactly ''. Nothing is trimmed: a
// whitespace-only value or ' capture ' is an unknown transport, not a silent no-op.
// Every rejection below is a fixed string; no environment value is ever interpolated.
export function readCaptureConfig(env: Environment = process.env): CaptureConfig | undefined {
  const transport = env['EMAIL_TRANSPORT']
  if (transport === undefined || transport === '') return undefined
  if (transport !== captureTransport) throw new Error('EMAIL_TRANSPORT must be capture when set')
  if (appEnvironment(env) === 'production') throw new Error('EMAIL_TRANSPORT=capture is not allowed in production')
  // A legacy staging marker or a default local mode is not an explicit decision: a production
  // build/server may only capture when APP_ENV says local or staging out loud.
  if (env['NODE_ENV'] === 'production' && env['APP_ENV'] !== 'local' && env['APP_ENV'] !== 'staging') {
    throw new Error('EMAIL_TRANSPORT=capture requires an explicit APP_ENV=local or APP_ENV=staging when NODE_ENV=production')
  }
  if (env['EMAIL_PROVIDER']?.trim() === 'brevo') throw new Error('EMAIL_PROVIDER=brevo is not allowed with EMAIL_TRANSPORT=capture')
  if (env['BREVO_API_KEY']) throw new Error('BREVO_API_KEY must be empty with EMAIL_TRANSPORT=capture')
  const directory = env['EMAIL_CAPTURE_DIR']?.trim()
  if (!directory || !isAbsolute(directory)) throw new Error('EMAIL_CAPTURE_DIR must be an absolute path with EMAIL_TRANSPORT=capture')
  return { directory }
}

// Tiny server-boot assertion: unknown or unsafe capture config fails fast. Unset/empty is a true
// no-op, and readEmailConfig is deliberately not involved.
export function assertCaptureBootConfig(env: Environment = process.env): void {
  readCaptureConfig(env)
}

function sanitizeKey(value: unknown) {
  const key = typeof value === 'string' ? value.slice(0, 100).replace(/[^A-Za-z0-9_-]/g, '-') : ''
  return key || 'no-key'
}

async function secureDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const info = await stat(directory)
  if (!info.isDirectory()) throw new Error('capture directory is not a directory')
  if ((info.mode & 0o077) !== 0) await chmod(directory, 0o700)
}

export function captureProvider(config: CaptureConfig, clock: CaptureClock = () => new Date()): EmailProvider {
  return {
    name: captureTransport,
    dryRun: false,
    async send(email: OutgoingEmail): Promise<SendResult> {
      try {
        const capturedAt = clock().toISOString()
        const idempotencyKey = typeof email.idempotencyKey === 'string' ? email.idempotencyKey : ''
        const safeKey = sanitizeKey(idempotencyKey)
        const stamp = capturedAt.replace(/\D/g, '')
        const payload = {
          capturedAt, idempotencyKey, to: email.to, subject: email.subject, html: email.html, text: email.text,
          unsubscribeUrl: email.unsubscribeUrl, tags: email.tags,
          ...(email.templateKey ? { templateKey: email.templateKey } : {}),
          ...(email.senderName ? { senderName: email.senderName } : {}),
        }
        const contents = JSON.stringify(payload) + '\n'
        await secureDirectory(config.directory)
        let tempPath: string | undefined
        try {
          // A full 128-bit UUID keeps two sends of the same key in the same millisecond from
          // sharing a final name. The exclusive temp create still guards against UUID/path reuse.
          const nonce = randomUUID()
          let handle
          let finalPath: string | undefined
          for (let serial = 0; serial < 1000; serial++) {
            const suffix = serial === 0 ? nonce : `${nonce}-${serial}`
            const candidate = join(config.directory, `.${stamp}-${safeKey}-${suffix}.tmp`)
            try {
              handle = await open(candidate, 'wx', 0o600)
              tempPath = candidate
              finalPath = join(config.directory, `${stamp}-${safeKey}-${suffix}.json`)
              break
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
            }
          }
          if (!handle || !tempPath || !finalPath) throw new Error('capture temporary file could not be created')
          try {
            await handle.writeFile(contents, 'utf8')
          } finally {
            await handle.close()
          }
          await chmod(tempPath, 0o600)
          await rename(tempPath, finalPath)
          tempPath = undefined
          return { ok: true, messageId: `capture:${idempotencyKey || safeKey}` }
        } finally {
          // Only the exclusively created temporary file is ever removed; never a final capture
          // or a file that was already in the directory.
          if (tempPath) await unlink(tempPath).catch(() => {})
        }
      } catch {
        return { ok: false, code: 'capture_write_failed', outcome: 'retry' }
      }
    },
  }
}
