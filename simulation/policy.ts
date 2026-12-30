import type {Connection} from '../database/transaction.ts'
import type {OfferingCourse} from '../offering/domain.ts'
import {requirePaymentSimulation} from './config.ts'
export type SimulationContext = Readonly<{learnerId:number}>
/** Only server-authenticated test learners. Password sessions are a local proof seam only. */
export async function simulationLearner(db: Pick<Connection,'query'>, user: unknown) {
  requirePaymentSimulation()
  const u = user as {id?:number;role?:string;disabled?:boolean;_strategy?:string}|null
  if (!u || u.role !== 'learner' || u.disabled || !Number.isSafeInteger(u.id) ||
    (process.env.APP_ENV !== 'local' && u._strategy !== 'google-learner-session')) throw new Error('simulation_test_learner_required')
  const {rows:[row]} = await db.query<{id:number;email:string}>(
    "SELECT id,email FROM users WHERE id=$1 AND role='learner' AND disabled=false AND test_user=true" +
    (process.env.APP_ENV === 'local' ? '' : ' AND google_subject IS NOT NULL')+' FOR SHARE', [u.id])
  if (!row) throw new Error('simulation_test_learner_required')
  return row
}
/** An ephemeral projection; never modifies course data or public resolver behavior. */
export function simulationOffering<T extends OfferingCourse>(course:T, context?:SimulationContext):T {
  if (!context) return course
  requirePaymentSimulation()
  if (course.slug !== 'masa-banishima') throw new Error('simulation_course_unavailable')
  return {...course,schedule:{...course.schedule,paymentRequiresDates:false}}
}
