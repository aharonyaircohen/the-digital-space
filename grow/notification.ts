import { normalizePhone } from '../students/phone.ts'

type Fields = Record<string, unknown>
export const record = (value: unknown): Fields | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : null
export function growText(value: unknown, size = 254) {
  const text = typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? String(value).trim() : ''
  return text && text.length <= size && !/[\u0000-\u001f\u007f]|[\ud800-\udfff]/u.test(text) ? text : null
}
export function growEmail(value: unknown) {
  const text = growText(value)?.toLowerCase()
  return text && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text) ? text : null
}
const opaqueId = (value: unknown) => {
  const text = growText(value, 160)
  return text && /^[a-z0-9._:-]+$/i.test(text) ? text : null
}
function money(value: unknown) {
  const text = growText(value, 12)
  return text && /^\d{1,8}(?:\.\d{1,2})?$/.test(text) ? text : null
}
function count(value: unknown) {
  const text = growText(value, 8)
  return text && /^\d+$/.test(text) ? Number(text) : null
}

function formObject(entries: Iterable<[string, FormDataEntryValue]>) {
  const root: Fields = Object.create(null)
  for (const [key, value] of entries) {
    if (typeof value !== 'string' || !/^[\w-]+(?:\[[\w-]+\]){0,5}$/.test(key)) return null
    const parts = key.match(/[\w-]+/g)!
    if (parts.some(part => ['__proto__', 'constructor', 'prototype'].includes(part))) return null
    let target = root
    for (const part of parts.slice(0,-1)) {
      if (target[part] === undefined) target[part] = Object.create(null)
      const nested = record(target[part])
      if (!nested) return null
      target = nested
    }
    const last = parts[parts.length - 1]
    if (target[last] !== undefined) return null
    target[last] = value
  }
  return root
}

export async function parseGrowBody(body: Uint8Array, contentType: string) {
  try {
    const mediaType = contentType.split(';')[0].trim().toLowerCase()
    if (mediaType === 'application/json') return record(JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(body)))
    if (mediaType === 'application/x-www-form-urlencoded') {
      return formObject(new URLSearchParams(new TextDecoder('utf-8', {fatal:true}).decode(body)))
    }
    if (mediaType === 'multipart/form-data') {
      return formObject(await new Response(Buffer.from(body), {headers:{'content-type':contentType}}).formData())
    }
  } catch {
    return null
  }
  return null
}

export const approvalFields = [
  'transactionId','transactionToken','transactionTypeId','paymentType','sum','firstPaymentSum','periodicalPaymentSum',
  'paymentsNum','allPaymentsNum','paymentDate','asmachta','description','fullName','payerPhone','payerEmail',
  'cardSuffix','cardType','cardTypeCode','cardBrand','cardBrandCode','cardExp','processId','processToken',
  'paymentLinkProcessId','paymentLinkProcessToken',
] as const
export type ApprovalFields = Partial<Record<typeof approvalFields[number], string>>

export function approvalDataForStorage(approval: ApprovalFields | null | undefined) {
  if (!approval) return null
  const rest = {...approval}
  delete (rest as Record<string, unknown>).cardExp
  return rest
}

function gmailField(fields: unknown) {
  const items = Array.isArray(fields) ? fields : Object.values(record(fields) ?? {})
  for (const field of items) {
    const item = record(field)
    if (!item) continue
    const label = growText(item.label ?? item.name ?? item.fieldName ?? item.fieldLabel ?? item.title)
    if (/gmail/i.test(label ?? '') || (growText(item.key ?? item.fieldKey)?.toLowerCase() === 'gmail')) {
      const email = growEmail(item.value ?? item.fieldValue)
      if (email) return email
    }
  }
  return null
}

export function growNotification(body: Fields | null) {
  const modern = record(body?.data)
  const fields = modern ?? body ?? {}
  const legacyCode = opaqueId(fields.transactionCode)
  const transaction = modern ? opaqueId(fields.transactionId) : legacyCode
  const asmachta = growText(fields.asmachta, 160)
  const paid = modern ? growText(fields.statusCode) === '2' : !!(transaction && asmachta)
  const payerEmail = growEmail(fields.payerEmail)
  const loginEmail = (modern ? gmailField(fields.dynamicFields) : growEmail(record(fields.purchaseCustomField)?.gmail)) ?? payerEmail
  const approval: ApprovalFields = {}
  if (modern && paid && transaction && opaqueId(fields.transactionToken)) {
    for (const key of approvalFields) {
      const value = growText(fields[key], 2048)
      if (value !== null) approval[key] = value
    }
  }
  const receipt = {
    transaction: transaction && (modern ? transaction : 'code:' + transaction),
    eventId: transaction && (modern ? 'txn:' : 'code:') + (transaction ?? ''),
    paid, asmachta, statusCode: modern ? growText(fields.statusCode, 32) : paid ? '2' : null,
    statusText: growText(fields.status, 160), sum: money(modern ? fields.sum : fields.paymentSum),
    paymentsNum: count(fields.paymentsNum), allPaymentsNum: count(fields.allPaymentsNum),
    paymentType: growText(fields.paymentType, 64), transactionTypeId: growText(fields.transactionTypeId, 64),
    payerName: growText(fields.fullName, 120), payerEmail, loginEmail,
    payerPhone: normalizePhone(growText(fields.payerPhone, 64)),
    pageId: opaqueId(modern ? fields.paymentLinkProcessId : fields.purchasePageKey),
  }
  return {receipt, approval: approval.transactionToken ? approval : null}
}
export type GrowReceipt = ReturnType<typeof growNotification>['receipt']

export function reviewReason(receipt: GrowReceipt, course: {expected_sum: string | null; page_id: string | null} | undefined) {
  if (!receipt.loginEmail) return 'missing_email'
  if (!course) return 'unknown_course'
  if (course.expected_sum !== null && (receipt.sum === null || Number(receipt.sum) < Number(course.expected_sum))) return 'sum_mismatch'
  if (course.page_id && receipt.pageId !== course.page_id) return 'page_mismatch'
  return null
}
