import {conversionReceiptGate} from '../conversion/checkout.ts'
import type {Connection} from '../database/transaction.ts'
import type {GrowReceipt} from '../grow/notification.ts'
import {decimalToMinor} from './domain.ts'
import {providerReference} from './provider.ts'
import {intentReceiptReason, loadIntent} from './store.ts'
/** Uses only persisted inbox time or a proven provider reference. Browser dates and email never correlate. */
export async function verifyOfferingReceipt(db:Connection,courseId:number,receipt:GrowReceipt,receivedAt:string) {
 const gate=await conversionReceiptGate(db,courseId);if(gate)return gate
 const ref=providerReference(receipt)
 if (ref.kind==='verified') {
  const intent=await loadIntent(db,ref.id)
  if (!intent) return {reason:'missing_reference',version:'intent-v1'}
  const reason=intentReceiptReason(intent,receipt,courseId,receivedAt)
  return {reason,version:'intent-v1',priceMinor:Number(intent.price_minor),intentId:intent.id,email:intent.login_email}
 }
 const {rows:[course]}=await db.query<{commerce_verification_policy:string|null}>('SELECT commerce_verification_policy FROM courses WHERE id=$1 FOR SHARE',[courseId])
 if (!course) return {reason:'unknown_course',version:'policy-v1'}
 // The inbox timestamp is created on authenticated intake, never supplied by a browser.
 // No verified provider transaction-time adapter currently exists. A newly arrived
 // late receipt cannot assert that it predates the irreversible cutover.
 const {rows:[history]}=await db.query<{id:number;policy:string;expected_page_id:string|null;expected_price_minor:string|null}>(`SELECT id,policy,expected_page_id,expected_price_minor FROM offering_policy_history
  WHERE course_id=$1 AND effective_at<=$2 ORDER BY revision DESC LIMIT 1`,[courseId,receivedAt])
 if (ref.kind==='ambiguous' || !history || history.policy!=='legacyGrandfathered') return {reason:'missing_reference',version:'policy-v1',historyId:history?.id}
 const amount=decimalToMinor(receipt.sum), threshold=history.expected_price_minor===null?null:Number(history.expected_price_minor)
 const reason=!receipt.loginEmail?'missing_email':!history.expected_page_id||threshold===null?'evidence_missing':
  receipt.pageId!==history.expected_page_id?'page_mismatch':amount===null||amount<threshold?'sum_mismatch':null
 return {reason,version:'legacy-pinned-v1',priceMinor:threshold,historyId:history.id}
}
