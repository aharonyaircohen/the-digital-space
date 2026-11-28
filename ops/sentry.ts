import type { ErrorEvent, Integration, TransactionEvent } from '@sentry/core'

const categories = new Set(['request', 'outbox', 'backup'])
const validEnvironment = (value: string | undefined) => ['local', 'staging', 'production'].includes(value || '') ? value : undefined
const validRelease = (value: string | undefined) => value && /^[a-f0-9]{40}$/i.test(value) ? value : undefined
const operations = new Set(['http.server', 'http.client', 'navigation', 'pageload', 'db', 'function', 'ui.load'])

const opsFiles = new Set(['backup-cli.ts','backup-config.ts','backup-db.ts','backup-storage.ts','job.ts','job-error.ts','retention.ts'])
const opsFunctions = new Set(['backup','backupSettings','assertRestoreTarget','databaseIdentity','pgCommand',
  'createDump','restoreScratch','listBackups','uploadAndPrune','jobStep','runJob','expiredBackups'])

function traceContext(trace: NonNullable<ErrorEvent['contexts']>['trace']) {
  if (!trace || !/^[a-f0-9]{32}$/i.test(trace.trace_id) || !/^[a-f0-9]{16}$/i.test(trace.span_id)) return undefined
  return {trace_id: trace.trace_id, span_id: trace.span_id}
}

export function scrubError(event: ErrorEvent): ErrorEvent {
  const category = event.tags?.category
  const trace = traceContext(event.contexts?.trace)
  return {
    type: undefined, event_id: event.event_id, timestamp: event.timestamp, platform: event.platform === 'node' ? 'node' : 'javascript',
    level: 'error', environment: validEnvironment(event.environment), release: validRelease(event.release),
    ...(trace ? {contexts: {trace}} : {}),
    ...(typeof category === 'string' && categories.has(category) ? {tags: {category}} : {}),
    exception: {values: (event.exception?.values ?? [{}]).map(value => ({
      type: 'Error', value: 'Application failure',
      stacktrace: {frames: (value.stacktrace?.frames ?? []).map(frame => {
        const basename = frame.filename?.match(/(?:^|\/)ops\/([a-z-]+\.ts)$/)?.[1]
        const trusted = !!basename && opsFiles.has(basename)
        return {
          function: trusted && frame.function && opsFunctions.has(frame.function) ? frame.function : undefined,
          filename: trusted ? basename : frame.filename?.match(/(?:^|\/)((?:\.next|_next)\/(?:server|static)\/[a-z0-9_./\[\]()-]+\.(?:js|mjs))$/i)?.[1],
          lineno: frame.lineno, colno: frame.colno, in_app: frame.in_app,
        }
      })},
    }))},
  }
}

export function scrubTransaction(event: TransactionEvent): TransactionEvent {
  const trace = traceContext(event.contexts?.trace)
  const operation = event.contexts?.trace?.op
  return {
    type: 'transaction', transaction: operation && operations.has(operation) ? operation : 'application',
    event_id: event.event_id, start_timestamp: event.start_timestamp, timestamp: event.timestamp,
    environment: validEnvironment(event.environment), release: validRelease(event.release),
    ...(trace ? {contexts: {trace}} : {}),
    // Drop span arguments, URLs, query strings, headers, and descriptions.
    spans: [],
  }
}

export const telemetryOptions = {
  sendDefaultPii: false,
  autoSessionTracking: false,
  integrations: (defaults: Integration[]) => defaults.filter(integration =>
    !['BrowserSession', 'ProcessSession', 'Session', 'RequestSession'].includes(integration.name)),
  tracesSampleRate: 0.05,
  traceLifecycle: 'static' as const,
  beforeSendTransaction: scrubTransaction,
  beforeBreadcrumb: () => null,
  beforeSend: (event: ErrorEvent, hint: {attachments?: unknown[]}) => {
    if (hint.attachments) hint.attachments.length = 0
    return scrubError(event)
  },
}
