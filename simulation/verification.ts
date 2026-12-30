import type {Connection} from '../database/transaction.ts'
import type {GrowReceipt} from '../grow/notification.ts'
import {intentReceiptReason,loadIntent} from '../offering/store.ts'
import {requireSimulationCheckout} from './prerequisites.ts'
import {requirePaymentSimulation} from './config.ts'
import {simulationLearner,type SimulationContext} from './policy.ts'
export type SimulationReceiptContext = SimulationContext & {intentId:string}
export async function verifySimulationReceipt(db:Connection,inboxId:number,courseId:number,receipt:GrowReceipt,receivedAt:string,context:SimulationReceiptContext) {
  requirePaymentSimulation()
  const {rows:[inbox]}=await db.query("SELECT id FROM webhook_inbox WHERE id=$1 AND provider='payment_simulation'",[inboxId])
  if(!inbox)throw new Error('simulation_provenance_required')
  const learner=await simulationLearner(db,{id:context.learnerId,role:'learner',_strategy:'google-learner-session'})
  const intent=await loadIntent(db,context.intentId)
  if(!intent || intent.login_email!==learner.email || receipt.loginEmail!==learner.email)throw new Error('simulation_identity_mismatch')
  const reason=intentReceiptReason(intent,receipt,courseId,receivedAt)
  if(reason)throw new Error(reason)
  const run=await requireSimulationCheckout(db,intent.id,{id:learner.id,role:'learner',_strategy:'google-learner-session'})
  if(run.status!=='pending'||+new Date(run.expires_at)<=Date.now())throw new Error('simulation_invitation_expired')
  return {reason:null,version:'intent-v1',priceMinor:Number(intent.price_minor),intentId:intent.id,email:intent.login_email}
}
