import {captureTransport, readCaptureConfig} from './capture.ts'
import {normalizeEmailAddress} from './normalize-address.ts'
import {normalizedEmailOrigin, readEmailPolicy, type EmailType} from './policy.ts'

type Environment = Record<string, string | undefined>
export type EmailProviderName = 'log' | 'brevo'
export type EmailConfig = {
  enabled: boolean
  masaEnabled?: boolean
  provider: EmailProviderName
  apiKey?: string
  from?: {email: string; name: string}
  replyTo?: string
  allowlist: string[] | null
  linkSecret?: string
  serverURL?: string
  // Only present when EMAIL_TRANSPORT is explicitly set to capture. Unset or empty leaves the
  // log/brevo config shape exactly as it was.
  transport?: 'capture'
  captureDir?: string
  allowedTypes: EmailType[]
  enrollmentCutoff: Date | null
  testRecipient?: string
}

export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Sender approved by Aharon (29.11.2026). Each value can be overridden by its env variable.
// Reply-to: Aharon's general course mailbox. EMAIL_REPLY_TO overrides it; an explicitly empty
// EMAIL_REPLY_TO sends without a replyTo, so replies go to the sender address.
export const defaultSender = {email: 'masa@gameofcreation.tech', name: 'מסע בנשימה', replyTo: 'the.digital.reality.space@gmail.com'}

export type SenderSettings = {from: {email: string; name: string}; replyTo: string | null; warnings: string[]}
// The sender as configured, without throwing, for the admin preview, the seed log and the worker.
export function senderSettings(env: Environment = process.env): SenderSettings {
  const from = {email: env.EMAIL_FROM_ADDRESS?.trim() || defaultSender.email, name: env.EMAIL_FROM_NAME?.trim() || defaultSender.name}
  const replyTo = env.EMAIL_REPLY_TO === undefined ? defaultSender.replyTo : env.EMAIL_REPLY_TO.trim() || null
  const warnings: string[] = []
  if (!emailPattern.test(from.email)) warnings.push('EMAIL_FROM_ADDRESS is not a valid email address.')
  if (replyTo && !emailPattern.test(replyTo)) warnings.push('EMAIL_REPLY_TO is not a valid email address.')
  return {from, replyTo, warnings}
}

export function linkSecret(env: Environment = process.env) {
  const secret = env.EMAIL_LINK_SECRET || undefined
  if (secret && (secret.length < 32 || secret.trim() !== secret)) {
    throw new Error('EMAIL_LINK_SECRET must be at least 32 characters with no surrounding whitespace')
  }
  return secret
}

// Sending is off unless EMAIL_SENDING_ENABLED=true. EMAIL_PROVIDER defaults to log, a dry run that
// computes due emails without recording or delivering them.
export function readEmailConfig(env: Environment = process.env): EmailConfig {
  const flag = env.EMAIL_SENDING_ENABLED || 'false'
  if (flag !== 'true' && flag !== 'false') throw new Error('EMAIL_SENDING_ENABLED must be true or false')
  const provider = (env.EMAIL_PROVIDER || 'log') as EmailProviderName
  if (provider !== 'log' && provider !== 'brevo') throw new Error('EMAIL_PROVIDER must be log or brevo')
  // Validated before the disabled short-circuit: an unsafe capture setting is a config error
  // even when nothing would be sent.
  const capture = readCaptureConfig(env)
  const allowlist = env.EMAIL_ALLOWLIST?.trim()
    ? env.EMAIL_ALLOWLIST.split(',').map(item => normalizeEmailAddress(item)).filter(Boolean)
    : null
  if (allowlist?.some(item => !emailPattern.test(item))) throw new Error('EMAIL_ALLOWLIST must be comma-separated email addresses')
  if (env.EMAIL_MASA_ENABLED && !['true', 'false'].includes(env.EMAIL_MASA_ENABLED)) throw new Error('EMAIL_MASA_ENABLED must be true or false')
  const policy = readEmailPolicy(env)
  const config: EmailConfig = {enabled: flag === 'true', provider, allowlist, ...policy, ...(env.EMAIL_MASA_ENABLED === 'true' ? {masaEnabled: true} : {})}
  if (capture) {
    config.transport = captureTransport
    config.captureDir = capture.directory
  }
  if (!config.enabled) return config
  config.linkSecret = linkSecret(env)
  const server = normalizedEmailOrigin(env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL)
  if (!config.linkSecret) throw new Error('EMAIL_LINK_SECRET is required with EMAIL_SENDING_ENABLED=true')
  if (!server) throw new Error('SERVER_URL is required with EMAIL_SENDING_ENABLED=true')
  config.serverURL = server.replace(/\/+$/, '')
  if (provider === 'brevo') {
    if (!config.serverURL.startsWith('https://')) throw new Error('SERVER_URL must be an https:// origin with EMAIL_PROVIDER=brevo')
    const apiKey = env.BREVO_API_KEY || undefined
    if (!apiKey || !/^\S+$/.test(apiKey)) throw new Error('BREVO_API_KEY is required with EMAIL_PROVIDER=brevo')
    const {from, replyTo} = senderSettings(env)
    if (!emailPattern.test(from.email)) throw new Error('EMAIL_FROM_ADDRESS must be an email address')
    if (replyTo && !emailPattern.test(replyTo)) throw new Error('EMAIL_REPLY_TO must be an email address')
    Object.assign(config, {apiKey, from}, replyTo ? {replyTo} : {})
  }
  return config
}
