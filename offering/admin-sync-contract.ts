import {z} from 'zod'

export const syncSlug = z.string().max(100).regex(/^(?=.*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/)
export const syncInput = z.object({slug:syncSlug,expectedVersion:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
export const syncMessages = {
  invalid_course_id:'Invalid course ID.', invalid_input:'Invalid request.', authentication_required:'Authentication required.',
  forbidden:'Administrator access required.', origin_required:'Same-origin request required.', course_unavailable:'Course not found.',
  stale_state:'Course settings changed. Refresh and try again.', slug_mismatch:'Course settings changed. Refresh and try again.',
  evidence_required:'Reviewed offering evidence is required before synchronization.', evidence_conflict:'Reviewed offering evidence is stale or inconsistent.',
  configuration_required:'Waitlist configuration is required before synchronization.', activation_required:'Waitlist activation is unavailable.',
  course_blocked:'This course is unavailable for synchronization.', rate_limited:'Too many requests. Try again shortly.',
  body_too_large:'Request body is too large.', unsupported_content_type:'Use application/json.',
  temporarily_unavailable:'Unable to synchronize. Try again.', method_not_allowed:'Method not allowed.',
} as const
export type SyncCode = keyof typeof syncMessages
export type SyncStatus = {
  courseId:number; reconciled:boolean; policyMode:'waitlist'|'open'|'closed'|null;
  commerceMode:string; commerceRevision:number; policyRevision:number;
  eligible:boolean; blockers:SyncCode[]; effectiveActive:boolean; cohortOverrides:boolean; version:string
}
export const policyLabels = {waitlist:'Waitlist',open:'Open',closed:'Closed'} as const
export const syncSuccess = (changed:boolean) => changed ? 'Offering and waitlist synchronized.' : 'Already synchronized. No changes were needed.'
