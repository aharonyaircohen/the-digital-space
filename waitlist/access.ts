import type {FieldAccess} from 'payload'
import {enabledAdmin} from '../cms/admin.ts'
/** Native editors keep legacy access until the explicit course opt-in. */
export const legacyRegistrationAccess: FieldAccess = async ({req,doc}) => {
  if (!enabledAdmin(req)) return false
  if (!doc?.id) return true
  const {rows}=await req.payload.db.pool.query('SELECT id FROM course_registration_policies WHERE course_id=$1',[doc.id])
  return rows.length===0
}
