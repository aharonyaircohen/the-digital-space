type Environment = Record<string, string | undefined>
export type EmailProviderName = 'log' | 'brevo'
export type EmailConfig = {
  enabled: boolean
  provider: EmailProviderName
  apiKey?: string
  from?: {email: string; name: string}
  replyTo?: string
  allowlist: string[] | null
  linkSecret?: string
  serverURL?: string
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// Sender approved by Aharon (29.11.2026). Each value can be overridden by its env variable.
export const defaultSender = {email: 'masa@gameofcreation.tech', name: 'מסע בנשימה', replyTo: 'service@gameofcreation.tech'}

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
  const allowlist = env.EMAIL_ALLOWLIST?.trim()
    ? env.EMAIL_ALLOWLIST.split(',').map(item => item.trim().toLowerCase()).filter(Boolean)
    : null
  if (allowlist?.some(item => !emailPattern.test(item))) throw new Error('EMAIL_ALLOWLIST must be comma-separated email addresses')
  const config: EmailConfig = {enabled: flag === 'true', provider, allowlist}
  if (!config.enabled) return config
  config.linkSecret = linkSecret(env)
  const server = env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL
  if (!config.linkSecret) throw new Error('EMAIL_LINK_SECRET is required with EMAIL_SENDING_ENABLED=true')
  if (!server || !/^https?:\/\//.test(server)) throw new Error('SERVER_URL is required with EMAIL_SENDING_ENABLED=true')
  config.serverURL = server.replace(/\/+$/, '')
  if (provider === 'brevo') {
    if (!config.serverURL.startsWith('https://')) throw new Error('SERVER_URL must be an https:// origin with EMAIL_PROVIDER=brevo')
    const apiKey = env.BREVO_API_KEY || undefined
    if (!apiKey || !/^\S+$/.test(apiKey)) throw new Error('BREVO_API_KEY is required with EMAIL_PROVIDER=brevo')
    const email = env.EMAIL_FROM_ADDRESS?.trim() || defaultSender.email
    const name = env.EMAIL_FROM_NAME?.trim() || defaultSender.name
    if (!emailPattern.test(email)) throw new Error('EMAIL_FROM_ADDRESS must be an email address')
    const replyTo = env.EMAIL_REPLY_TO?.trim() || defaultSender.replyTo
    if (!emailPattern.test(replyTo)) throw new Error('EMAIL_REPLY_TO must be an email address')
    Object.assign(config, {apiKey, from: {email, name}, replyTo})
  }
  return config
}
