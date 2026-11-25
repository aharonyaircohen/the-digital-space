const explicitStaging = process.env.PAYLOAD_RENDER_STAGING === '1'

export function isRenderStaging() {
  return explicitStaging
}

export function validateConnection(connectionString: string): string | undefined {
  const db = new URL(connectionString)
  if (explicitStaging) {
    const host = process.env.RENDER_EXTERNAL_HOSTNAME || ''
    if (process.env.RENDER !== 'true' || !/^[a-z0-9][a-z0-9-]+\.onrender\.com$/.test(host)
      || !/^dpg-[a-z0-9]+-[a-z0-9]+$/.test(db.hostname)
      || !['postgres:', 'postgresql:'].includes(db.protocol)) {
      throw new Error('Render staging requires the Render-provided hostname and internal Render Postgres URL')
    }
    if (!process.env.PAYLOAD_MEDIA_DIR?.startsWith('/tmp/')) {
      throw new Error('Set a dedicated /tmp path for synthetic staging media')
    }
    return 'https://' + host
  }
  if (process.env.NODE_ENV === 'production' && process.env.PAYLOAD_LOCAL_BENCHMARK !== '1') {
    throw new Error('Production-mode requires an explicit local benchmark or Render staging')
  }
  if (db.hostname !== '127.0.0.1') throw new Error('This proof requires IPv4 loopback PostgreSQL')
}

export function renderBootstrapAllowed(path: string[] = []): boolean {
  return !explicitStaging || !['first-register', 'create-first-user', 'forgot-password', 'reset-password'].some((segment) =>
    path.some((candidate) => candidate.toLowerCase() === segment))
}
