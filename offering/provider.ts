import {createHash, randomBytes, timingSafeEqual} from 'node:crypto'
import {decimalToMinor} from './domain.ts'
import {normalizePhone} from '../students/phone.ts'
import {requirePaymentSimulation} from '../simulation/config.ts'

/** No supported legacy reference adapter has been proven by a captured fixture. */
export const correlationReady = false
export function checkoutProviderUrl(_url: string, _intentId: string, simulation = false): string | null {
  if (simulation) {requirePaymentSimulation(); return '/payment-simulation/' + encodeURIComponent(_intentId)}
  void _url; void _intentId
  return null
}
export function providerReference(_receipt: unknown): {kind:'missing'} | {kind:'ambiguous'} | {kind:'verified'; id:string} {
  void _receipt
  return {kind:'missing'}
}

/* ---------------------------------------------------------------------------
 * Minimal Grow/Make reference adapter (grow-make-v1).
 * Construction/validation and callback normalization only; eligibility,
 * enrollment and transactions stay in offering/store.ts and grow/intake.ts.
 * ------------------------------------------------------------------------- */
export const GROW_MAKE_CONTRACT_VERSION = 'grow-make-v1'
export const GROW_MAKE_AMOUNT_MINOR = 36000
export const GROW_MAKE_CURRENCY = 'ILS'
const growMakeHosts = {sandbox:new Set(['sandbox.grow.link','sandbox.meshulam.co.il']),production:new Set(['pay.grow.link','secure.meshulam.co.il','meshulam.co.il'])}
const hex = (value: unknown, length: number): value is string => typeof value === 'string' && new RegExp('^[a-f0-9]{' + length + '}$').test(value)
const opaque = (value: unknown, max = 160) => {
  const text = typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? String(value).trim() : ''
  return text && text.length <= max && /^[A-Za-z0-9._:+-]+$/.test(text) ? text : null
}
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
export const growMakeHash = (value: string) => createHash('sha256').update(value).digest('hex')
export function matchesGrowMakeHash(value: string, stored: string | null | undefined) {
  const valid = hex(stored, 64)
  return timingSafeEqual(Buffer.from(growMakeHash(value), 'hex'), valid ? Buffer.from(stored!, 'hex') : Buffer.alloc(32)) && valid
}
export const newGrowMakeReference = () => randomBytes(16).toString('hex')
export const newGrowMakeNotifySecret = () => randomBytes(32).toString('hex')

export type GrowMakeCreationRequest = Readonly<{
  contractVersion: typeof GROW_MAKE_CONTRACT_VERSION
  environment: 'sandbox' | 'production'
  intentId: string
  registrationId: string
  fullName: string
  phone: string
  email: string
  expectedAmountMinor: typeof GROW_MAKE_AMOUNT_MINOR
  currency: typeof GROW_MAKE_CURRENCY
  notifyUrl: string
}>
export type GrowMakeCreationInput = {
  intentId: string
  reference: string
  environment: 'sandbox' | 'production'
  firstName: string
  lastName: string
  email: string
  phone: string | null
  notifyUrl: string
  requireMobile: boolean
}
/** Rejects browser-controlled amount, destination or connection; email is required by Grow sandbox. */
export function growMakeCreationRequest(input: GrowMakeCreationInput): {ok:true; value:GrowMakeCreationRequest} | {ok:false; reason:string} {
  if (!/^[a-f0-9-]{36}$/i.test(input.intentId) || !hex(input.reference, 32)) return {ok:false, reason:'invalid_intent'}
  const first = input.firstName?.trim() ?? '', last = input.lastName?.trim() ?? ''
  if (first.length < 2 || last.length < 2 || first.length + last.length > 160) return {ok:false, reason:'invalid_name'}
  const email = input.email?.trim().toLowerCase() ?? ''
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return {ok:false, reason:'missing_email'}
  const normalized = normalizePhone(input.phone)
  if (input.phone && !normalized) return {ok:false, reason:'invalid_phone'}
  if (input.requireMobile && !/^\+9725\d{8}$/.test(normalized??'')) return {ok:false, reason:'mobile_required'}
  let url: URL
  try {url = new URL(input.notifyUrl)} catch {return {ok:false, reason:'invalid_notify_url'}}
  const path = /^\/api\/webhooks\/grow-make\/([a-f0-9]{64})$/.exec(url.pathname)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname || !path || url.search || url.hash) {
    return {ok:false, reason:'invalid_notify_url'}
  }
  return {ok:true, value:Object.freeze({
    contractVersion:GROW_MAKE_CONTRACT_VERSION, environment:input.environment, intentId:input.intentId,
    registrationId:input.reference, fullName:first + ' ' + last, phone:normalized??'', email,
    expectedAmountMinor:GROW_MAKE_AMOUNT_MINOR, currency:GROW_MAKE_CURRENCY, notifyUrl:input.notifyUrl,
  })}
}

export type GrowMakeLinkBinding = {
  processId: string
  processTokenHash: string
  paymentLinkProcessId: string
  paymentLinkProcessTokenHash: string
  paymentUrl: string
}
/** B must echo intent/reference/environment and return independently evidenced process pairs plus an approved HTTPS URL. */
export function parseGrowMakeCreationResponse(raw: unknown, request: GrowMakeCreationRequest, expectedHost?:string): {ok:true; value:GrowMakeLinkBinding} | {ok:false; reason:string} {
  const body = isRecord(raw) ? raw : null
  if (!body) return {ok:false, reason:'invalid_creation_response'}
  if (String(body.status)!=='1'||body.err!=='')return {ok:false,reason:'creation_failed'}
  if (body.contractVersion !== request.contractVersion || body.intentId !== request.intentId ||
    body.registrationId !== request.registrationId || body.environment !== request.environment) return {ok:false, reason:'creation_echo_mismatch'}
  const paymentUrl = body.paymentUrl
  if (typeof paymentUrl !== 'string') return {ok:false, reason:'invalid_payment_url'}
  let url: URL
  try {url = new URL(paymentUrl)} catch {return {ok:false, reason:'invalid_payment_url'}}
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !growMakeHosts[request.environment].has(url.hostname) || !!url.hash || !!expectedHost && url.hostname!==expectedHost) return {ok:false, reason:'invalid_payment_url'}
  const data = isRecord(body.data) ? body.data : body
  const processId = opaque(data.processId), processToken = opaque(data.processToken)
  const paymentLinkProcessId = opaque(data.paymentLinkProcessId), paymentLinkProcessToken = opaque(data.paymentLinkProcessToken)
  if (!processId || !processToken || !paymentLinkProcessId || !paymentLinkProcessToken) return {ok:false, reason:'missing_process_binding'}
  // Store both explicit pairs. Sanitized zero tokens prove neither equality nor a mapping.
  return {ok:true, value:{processId, processTokenHash:growMakeHash(processToken),
    paymentLinkProcessId, paymentLinkProcessTokenHash:growMakeHash(paymentLinkProcessToken), paymentUrl:url.href}}
}

export type GrowMakeCallbackFields = Readonly<{
  reference: string
  environment:string|null
  transactionId: string
  statusCode: string
  transactionTypeId: string
  paymentType: string
  paymentsNum: string
  allPaymentsNum: string
  firstPaymentMinor: number | null
  periodicalPaymentMinor: number | null
  amountMinor: number | null
  processId: string
  processToken: string
  paymentLinkProcessId: string
  paymentLinkProcessToken: string
  asmachta: string | null
  fullName: string | null
  payerPhone: string | null
  approval: {transactionId:string; transactionToken:string; fullName:string; payerPhone:string; asmachta:string} | null
}>
const scalar = (value: unknown, max = 160) => {
  const text = typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? String(value).trim() : ''
  return text && text.length <= max && !/[\u0000-\u001f\u007f]/u.test(text) ? text : null
}
/** Strict normalization of the captured form-encoded/JSON Grow callback; never identifies a learner by email. */
export function normalizeGrowMakeCallback(parsed: unknown): {ok:true; value:GrowMakeCallbackFields} | {ok:false; reason:string} {
  const body = isRecord(parsed) ? parsed : null
  if (!body) return {ok:false, reason:'invalid_body'}
  const err = body.err === undefined || body.err === null || body.err === '' ? '' : scalar(body.err, 64)
  const outerStatus = scalar(body.status, 16)
  if (err !== '' || outerStatus !== '1') return {ok:false, reason:'invalid_outer_status'}
  const data = isRecord(body.data) ? body.data : null
  if (!data) return {ok:false, reason:'invalid_body'}
  const customFields = isRecord(data.customFields) ? data.customFields : null
  const reference = customFields ? scalar(customFields.cField1, 64) : null
  if (!hex(reference, 32)) return {ok:false, reason:'invalid_reference'}
  const environment=body.environment??data.environment??null
  if(environment!==null && environment!=='sandbox' && environment!=='production')return {ok:false,reason:'invalid_environment'}
  if(body.environment && data.environment && body.environment!==data.environment)return {ok:false,reason:'invalid_environment'}
  const transactionId = opaque(data.transactionId)
  const statusCode = scalar(data.statusCode, 16), transactionTypeId = scalar(data.transactionTypeId, 16)
  const paymentType = scalar(data.paymentType, 16), paymentsNum = scalar(data.paymentsNum, 16), allPaymentsNum = scalar(data.allPaymentsNum, 16)
  const processId = opaque(data.processId), processToken = opaque(data.processToken, 256)
  const paymentLinkProcessId = opaque(data.paymentLinkProcessId), paymentLinkProcessToken = opaque(data.paymentLinkProcessToken, 256)
  if (!transactionId || !statusCode || !transactionTypeId || !paymentType || !paymentsNum || !allPaymentsNum ||
    !processId || !processToken || !paymentLinkProcessId || !paymentLinkProcessToken) return {ok:false, reason:'missing_callback_fields'}
  if(data.currency!==undefined && data.currency!=='ILS')return {ok:false,reason:'invalid_currency'}
  const amountMinor = decimalToMinor(data.sum)
  const firstPaymentMinor=decimalToMinor(data.firstPaymentSum),periodicalPaymentMinor=decimalToMinor(data.periodicalPaymentSum)
  const asmachta = scalar(data.asmachta, 64)
  const fullName = scalar(data.fullName, 160)
  const payerPhone = scalar(data.payerPhone, 64)
  const transactionToken = opaque(data.transactionToken, 256)
  const approval = transactionToken && asmachta && fullName && payerPhone
    ? {transactionId, transactionToken, fullName, payerPhone, asmachta} : null
  return {ok:true, value:{reference, environment,transactionId, statusCode, transactionTypeId, paymentType, paymentsNum, allPaymentsNum,
    amountMinor, firstPaymentMinor,periodicalPaymentMinor,processId, processToken, paymentLinkProcessId, paymentLinkProcessToken, asmachta, fullName, payerPhone, approval}}
}

/** Canonical digest of the decision evidence (no PII, tokens or raw bodies). */
export function growMakeDecisionDigest(fields: GrowMakeCallbackFields) {
  return growMakeHash(JSON.stringify([GROW_MAKE_CONTRACT_VERSION, fields.reference, fields.transactionId,
    fields.environment,fields.statusCode, fields.transactionTypeId, fields.paymentType, fields.paymentsNum, fields.allPaymentsNum,
    fields.amountMinor,fields.firstPaymentMinor,fields.periodicalPaymentMinor,fields.processId, growMakeHash(fields.processToken),
    fields.paymentLinkProcessId, growMakeHash(fields.paymentLinkProcessToken),fields.approval?growMakeHash(JSON.stringify(fields.approval)):null]))
}

export type GrowMakeDecisionIntent = {
  id: string
  grow_make_reference?: string | null
  notify_secret_hash?: string | null
  reference?: string | null
  environment: string | null
  provider: string | null
  price_minor: string | number
  currency: string
  status: string
  payment_id: number | null
  expires_at: string | Date
  consent_snapshot: unknown
  screening_policy?: string | null
  screening_id?: number | null
}
export const toDecisionIntent = <T extends GrowMakeDecisionIntent>(row:T) => ({
  ...row, reference:row.reference ?? row.grow_make_reference ?? null,
})
export type GrowMakeDecisionBinding = {
  reference: string
  environment: string
  process_id: string
  process_token_hash: string
  payment_link_process_id: string
  payment_link_process_token_hash: string
}
export type GrowMakeDecisionPrevious = {decision_digest: string | null; approval_outcome: string | null; approval_eligible?:boolean}
export type GrowMakeDecision =
  | {kind:'accept'; digest:string; reason:null; approvalEligible:boolean}
  | {kind:'duplicate'; digest:string; reason:null; approvalEligible:boolean}
  | {kind:'review'; digest:string; reason:string; approvalEligible:boolean}
  | {kind:'conflict'; digest:string; reason:'decision_conflict'; approvalEligible:false}

const paidFieldsExact = (fields: GrowMakeCallbackFields) =>
  fields.statusCode === '2' && fields.transactionTypeId === '1' && fields.paymentType === '2' &&
  fields.paymentsNum === '0' && fields.allPaymentsNum === '1' && fields.firstPaymentMinor===0 && fields.periodicalPaymentMinor===0

/** Shared by real callbacks and the simulator; binding, exact amount and idempotency. */
export function evaluateGrowMakeDecision(input: {
  intent: GrowMakeDecisionIntent
  binding: GrowMakeDecisionBinding | null
  callback: GrowMakeCallbackFields
  previous: GrowMakeDecisionPrevious | null
  now?: string
}): GrowMakeDecision {
  const {intent, binding, callback, previous} = input
  const digest = growMakeDecisionDigest(callback)
  const review = (reason: string, approvalEligible = false): GrowMakeDecision => ({kind:'review', digest, reason, approvalEligible})
  if (intent.provider !== 'grow_make' || !hex(intent.reference, 32) || !intent.environment) return review('binding_mismatch')
  if(callback.environment!==null && callback.environment!==intent.environment)return review('binding_mismatch')
  if (callback.reference !== intent.reference) return review('reference_mismatch')
  if (!binding || binding.reference !== intent.reference || binding.environment !== intent.environment) return review('callback_before_binding')
  if (binding.process_id !== callback.processId || binding.payment_link_process_id !== callback.paymentLinkProcessId ||
    !matchesGrowMakeHash(callback.processToken, binding.process_token_hash) ||
    !matchesGrowMakeHash(callback.paymentLinkProcessToken, binding.payment_link_process_token_hash)) return review('binding_mismatch')
  if (previous) {
    if (previous.decision_digest === digest) {
      return {kind:'duplicate', digest, reason:null, approvalEligible:previous.approval_eligible===true && previous.approval_outcome !== 'approved' && !!callback.approval}
    }
    return {kind:'conflict', digest, reason:'decision_conflict', approvalEligible:false}
  }
  if (intent.status !== 'created' || intent.payment_id !== null) return review('intent_already_used')
  const expires = +new Date(intent.expires_at), now = +(input.now ? new Date(input.now) : new Date())
  if (!Number.isFinite(expires) || !Number.isFinite(now) || now >= expires) return review('intent_expired')
  if (!intent.consent_snapshot || intent.screening_policy && !intent.screening_id) return review('evidence_missing')
  // A bound amount/status/eligibility exception can be acknowledged, never auto-enrolled.
  const approvalEligible = !!callback.approval
  if (Number(intent.price_minor) !== GROW_MAKE_AMOUNT_MINOR || intent.currency !== GROW_MAKE_CURRENCY) return review('amount_mismatch', approvalEligible)
  if (!paidFieldsExact(callback)) return review('status_mismatch', approvalEligible)
  if (callback.amountMinor !== GROW_MAKE_AMOUNT_MINOR) return review('amount_mismatch', approvalEligible)
  return {kind:'accept', digest, reason:null, approvalEligible}
}
