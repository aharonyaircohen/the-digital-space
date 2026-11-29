import type {Pool} from '../database/transaction.ts'

export const CONSENT_GRACE_MS = 24 * 60 * 60 * 1000
export const CONSENT_MISSING = 'חסרה'
export const CONSENT_YES = 'כן'
export const CONSENT_UNEVALUATED = 'לא ניתן לבדוק'

export type PaymentConsentInput = {
  provider?: string | null
  courseId?: number | null
  loginEmail?: string | null
  payerEmail?: string | null
  paidAt?: Date | string | null
}

export type ConsentRecord = {
  courseId: number | null
  email: string | null
  createdAt: Date | string
  wordingVersion: string
}

export type ConsentMatch =
  | {status: 'yes'; createdAt: Date; wordingVersion: string}
  | {status: 'yes'; assumed: true}
  | {status: 'missing'}
  | {status: 'unevaluated'}

export function courseIdOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  if (value && typeof value === 'object' && 'id' in value) return courseIdOf((value as {id: unknown}).id)
  return null
}

export function normalizeConsentEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function paymentEmails(payment: PaymentConsentInput): string[] {
  return [...new Set([payment.loginEmail, payment.payerEmail].map(normalizeConsentEmail).filter(Boolean))]
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (value == null || value === '') return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(+date) ? null : date
}

export function matchPaymentConsent(payment: PaymentConsentInput, consents: readonly ConsentRecord[]): ConsentMatch {
  const paidAt = asDate(payment.paidAt)
  // A non-coupon row with no usable paid_at has no window to evaluate. Do not
  // treat a later consent as כן, and do not report it as merely missing.
  if (payment.provider !== 'coupon' && !paidAt) return {status: 'unevaluated'}
  const emails = paymentEmails(payment)
  const courseId = payment.courseId ?? null
  const deadline = paidAt ? new Date(paidAt.getTime() + CONSENT_GRACE_MS) : null
  const matches = consents.flatMap(consent => {
    if (courseId == null || consent.courseId !== courseId) return []
    if (!emails.length || !emails.includes(normalizeConsentEmail(consent.email))) return []
    const createdAt = asDate(consent.createdAt)
    if (!createdAt) return []
    if (deadline && createdAt.getTime() > deadline.getTime()) return []
    return [{createdAt, wordingVersion: consent.wordingVersion}]
  })
  matches.sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
  const latest = matches[0]
  if (latest) return {status: 'yes', createdAt: latest.createdAt, wordingVersion: latest.wordingVersion}
  if (payment.provider === 'coupon') return {status: 'yes', assumed: true}
  return {status: 'missing'}
}

export function formatConsentLabel(match: ConsentMatch): string {
  if (match.status === 'unevaluated') return CONSENT_UNEVALUATED
  if (match.status === 'missing') return CONSENT_MISSING
  if ('assumed' in match) return CONSENT_YES
  return `${CONSENT_YES}, ${match.createdAt.toISOString()}, ${match.wordingVersion}`
}

export function consentLabelFor(payment: PaymentConsentInput, consents: readonly ConsentRecord[]): string {
  return formatConsentLabel(matchPaymentConsent(payment, consents))
}

function consentKey(courseId: number | null, email: string): string {
  return `${courseId ?? ''}|${email}`
}

function consentsByCourseEmail(consents: readonly ConsentRecord[]): Map<string, ConsentRecord[]> {
  const index = new Map<string, ConsentRecord[]>()
  for (const consent of consents) {
    const key = consentKey(consent.courseId, normalizeConsentEmail(consent.email))
    const bucket = index.get(key)
    if (bucket) bucket.push(consent)
    else index.set(key, [consent])
  }
  return index
}

function consentsForPayment(index: Map<string, ConsentRecord[]>, payment: PaymentConsentInput): ConsentRecord[] {
  const courseId = payment.courseId ?? null
  if (courseId == null) return []
  const found = new Set<ConsentRecord>()
  for (const email of paymentEmails(payment)) {
    for (const consent of index.get(consentKey(courseId, email)) ?? []) found.add(consent)
  }
  return [...found]
}

export async function consentLabelsForPayments(pool: Pool, payments: PaymentConsentInput[]): Promise<string[]> {
  const courseIds = [...new Set(payments.map(payment => payment.courseId).filter((id): id is number => id != null))]
  const emails = [...new Set(payments.flatMap(paymentEmails))]
  const consents = courseIds.length && emails.length ? await loadConsents(pool, courseIds, emails) : []
  const index = consentsByCourseEmail(consents)
  return payments.map(payment => consentLabelFor(payment, consentsForPayment(index, payment)))
}

export async function loadPaymentConsentLabel(pool: Pool, payment: PaymentConsentInput): Promise<string> {
  const [label] = await consentLabelsForPayments(pool, [payment])
  return label
}

async function loadConsents(pool: Pool, courseIds: number[], emails: string[]): Promise<ConsentRecord[]> {
  const {rows} = await pool.query<{
    course_id: number | null
    email: string | null
    created_at: Date | string
    wording_version: string
  }>(
    `SELECT course_id, email, created_at, wording_version
     FROM course_consents
     WHERE course_id = ANY($1::int[])
       AND lower(btrim(email)) = ANY($2::text[])`,
    [courseIds, emails],
  )
  return rows.map(row => ({
    courseId: row.course_id,
    email: row.email,
    createdAt: row.created_at,
    wordingVersion: row.wording_version,
  }))
}

type PaymentData = Record<string, unknown>
type PaymentConsentRow = {
  id: number | string
  provider: string | null
  course_id: number | null
  login_email: string | null
  payer_email: string | null
  paid_at: Date | string | null
}

export type PaymentConsentRequest = {
  input: PaymentConsentInput
  id: number | string | null
  complete: boolean
}

function asRecord(value: unknown): PaymentData | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as PaymentData : null
}

function hasField(source: PaymentData | null, key: string): boolean {
  return !!source && Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined
}

/** Treat a missing key (or undefined) as omitted; an explicit null is a real empty value. */
export function consentInputFromPaymentData(data: unknown, siblingData?: unknown): PaymentConsentRequest {
  const doc = asRecord(data)
  const siblings = asRecord(siblingData)
  const has = (key: string) => hasField(doc, key) || hasField(siblings, key)
  const read = (key: string): unknown => {
    if (hasField(doc, key)) return doc![key]
    if (hasField(siblings, key)) return siblings![key]
    return undefined
  }
  const hasCourse = has('course') || has('course_id')
  const course = has('course') ? read('course') : read('course_id')
  const rawId = read('id')
  const loginEmail = read('loginEmail')
  const payerEmail = read('payerEmail')
  const paidAt = read('paidAt')
  const provider = read('provider')
  return {
    input: {
      provider: has('provider') ? (typeof provider === 'string' ? provider : null) : undefined,
      courseId: hasCourse ? courseIdOf(course) : undefined,
      loginEmail: has('loginEmail') ? (typeof loginEmail === 'string' ? loginEmail : null) : undefined,
      payerEmail: has('payerEmail') ? (typeof payerEmail === 'string' ? payerEmail : null) : undefined,
      paidAt: has('paidAt') ? (typeof paidAt === 'string' || paidAt instanceof Date ? paidAt : null) : undefined,
    },
    id: typeof rawId === 'number' || typeof rawId === 'string' ? rawId : null,
    complete: has('provider') && hasCourse && has('loginEmail') && has('payerEmail') && has('paidAt'),
  }
}

export async function loadPaymentConsentRows(pool: Pool, ids: readonly (number | string)[]): Promise<Map<string, PaymentConsentRow>> {
  const numericIds = [...new Set(ids.map(id => Number(id)).filter(id => Number.isInteger(id)))]
  if (!numericIds.length) return new Map()
  const {rows} = await pool.query<PaymentConsentRow>(
    `SELECT id, provider, course_id, login_email, payer_email, paid_at
     FROM payments WHERE id = ANY($1::int[])`,
    [numericIds],
  )
  return new Map(rows.map(row => [String(row.id), row]))
}

function inputFromRow(row: PaymentConsentRow): PaymentConsentInput {
  return {
    provider: row.provider,
    courseId: row.course_id,
    loginEmail: row.login_email,
    payerEmail: row.payer_email,
    paidAt: row.paid_at,
  }
}

export function consentBatchKey(input: PaymentConsentInput): string {
  let paidAt = ''
  if (input.paidAt != null && input.paidAt !== '') {
    const date = input.paidAt instanceof Date ? input.paidAt : new Date(input.paidAt)
    paidAt = Number.isNaN(+date) ? `invalid:${String(input.paidAt)}` : date.toISOString()
  }
  return [input.courseId ?? '', paymentEmails(input).join(','), input.provider ?? '', paidAt].join('|')
}

export type PaymentConsentBatcher = {
  resolve(request: PaymentConsentRequest): Promise<string>
}

/** Request-scoped DataLoader-style batcher: one row load and one consent load per tick. */
export function createPaymentConsentBatcher(pool: Pool): PaymentConsentBatcher {
  const cache = new Map<string, string>()
  type Pending = {
    request: PaymentConsentRequest
    resolve: (label: string) => void
    reject: (error: unknown) => void
  }
  let pending: Pending[] = []
  let scheduled = false

  function flush(): void {
    scheduled = false
    const batch = pending
    pending = []
    void (async () => {
      const needsRow = batch.filter(entry => !entry.request.complete && entry.request.id != null)
      const rows = needsRow.length ? await loadPaymentConsentRows(pool, needsRow.map(entry => entry.request.id!)) : new Map()
      const ready: {entry: Pending; input: PaymentConsentInput}[] = []
      for (const entry of batch) {
        if (entry.request.complete) {
          ready.push({entry, input: entry.request.input})
        } else if (entry.request.id != null) {
          const row = rows.get(String(entry.request.id))
          if (row) ready.push({entry, input: inputFromRow(row)})
        }
      }
      const unique = new Map<string, PaymentConsentInput>()
      for (const item of ready) {
        const key = consentBatchKey(item.input)
        if (!cache.has(key)) unique.set(key, item.input)
      }
      if (unique.size) {
        const labels = await consentLabelsForPayments(pool, [...unique.values()])
        let index = 0
        for (const key of unique.keys()) cache.set(key, labels[index++])
      }
      for (const entry of batch) {
        const item = ready.find(candidate => candidate.entry === entry)
        entry.resolve(item ? cache.get(consentBatchKey(item.input)) ?? CONSENT_UNEVALUATED : CONSENT_UNEVALUATED)
      }
    })().catch(error => {
      for (const entry of batch) entry.reject(error)
    })
  }

  return {
    resolve(request) {
      if (request.complete) {
        const cached = cache.get(consentBatchKey(request.input))
        if (cached !== undefined) return Promise.resolve(cached)
      }
      return new Promise<string>((resolve, reject) => {
        pending.push({request, resolve, reject})
        if (!scheduled) {
          scheduled = true
          queueMicrotask(flush)
        }
      })
    },
  }
}

const batchers = new WeakMap<object, PaymentConsentBatcher>()

export function getPaymentConsentBatcher(context: object | null | undefined, pool: Pool): PaymentConsentBatcher {
  if (!context || typeof context !== 'object') return createPaymentConsentBatcher(pool)
  const existing = batchers.get(context)
  if (existing) return existing
  const batcher = createPaymentConsentBatcher(pool)
  batchers.set(context, batcher)
  return batcher
}
