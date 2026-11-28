export type Environment = Readonly<Record<string, string | undefined>>

export function sentryDsn(value: string | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && /^[a-z0-9]+$/i.test(url.username) && !url.password &&
        /^\/(?:[a-z0-9_-]+\/)*\d+$/i.test(url.pathname) && !url.search && !url.hash) return value
  } catch {
    // Report only the configuration field.
  }
  throw new Error('SENTRY_DSN must be a valid HTTPS Sentry DSN')
}

export function releaseSha(env: Environment) {
  const sha = env.RENDER_GIT_COMMIT || env.SENTRY_RELEASE
  return sha && /^[a-f0-9]{40}$/i.test(sha) ? sha : undefined
}

export function validateHealthToken(token: string | undefined) {
  if (token !== undefined && (token.length < 32 || /\s/.test(token))) {
    throw new Error('HEALTH_TOKEN must have at least 32 characters and no whitespace')
  }
}
