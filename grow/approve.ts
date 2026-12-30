import {paymentSimulationEnabled} from '../simulation/config.ts'
import { retryAfterSeconds } from '../integrations/brevo.ts'
import type { GrowApprovalConfig } from './config.ts'
import { approvalFields, record } from './notification.ts'

export function approvalForm(config: GrowApprovalConfig, fields: Record<string, unknown>) {
  const form = new FormData()
  form.set('pageCode', config.pageCode)
  form.set('userId', config.userId)
  for (const key of approvalFields) {
    const value = fields[key]
    if (typeof value === 'string') form.set(key, value)
  }
  return form
}

export async function deliverGrow(config: GrowApprovalConfig, fields: Record<string, unknown>, send: typeof fetch) {
  if (paymentSimulationEnabled()) return {code:'grow_simulation_disabled',permanent:true}
  try {
    const response = await send(config.base + '/approveTransaction', {
      method:'POST', body:approvalForm(config, fields), redirect:'error', signal:AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      const retryAfter = response.status === 429 ? retryAfterSeconds(response.headers.get('retry-after')) : undefined
      return {code:'grow_http_' + response.status, permanent:response.status < 500 && response.status !== 429, retryAfter}
    }
    const body = record(await response.json())
    if (body?.status === 1 || body?.status === '1') return null
    const id = String(record(body?.err)?.id ?? '')
    return {code:/^\d{1,10}$/.test(id) ? 'grow_rejected_' + id : 'grow_invalid_response',
      permanent:body?.status === 0 || body?.status === '0'}
  } catch {
    return {code:'grow_unavailable', permanent:false}
  }
}
