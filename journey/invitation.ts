import type {Connection} from '../database/transaction.ts'
import {masaJourneyEnabled,masaConsentPath} from './policy.ts'

/** OAuth supplies verified email and the server-retained return path, never a form email.
 * Account creation grants no enrollment and consumes no payment authority. */
export async function invitedMasaIdentity(db:Pick<Connection,'query'>,identity:{email?:unknown;email_verified?:unknown},intent?:string) {
 if(!masaJourneyEnabled() || intent!==masaConsentPath || identity.email_verified!==true || typeof identity.email!=='string')return false
 const email=identity.email.trim().toLowerCase()
 const {rows}=await db.query(`SELECT i.id FROM waitlist_invitations i
 JOIN registration_offerings o ON o.id=i.offering_id
 JOIN courses c ON c.id=o.course_id
 JOIN course_waitlist_entries e ON e.id=i.entry_id AND e.course_id=c.id
 WHERE c.slug='masa-banishima' AND c.archived_at IS NULL AND NOT coalesce(c.registration_paused,false)
 AND o.capacity IS NULL AND o.state='priority_open' AND o.opening_revision=i.opening_revision
 AND o.starts_at<=clock_timestamp() AND o.expires_at>clock_timestamp() AND i.expires_at=o.expires_at
 AND i.status='active' AND i.learner_id IS NULL AND e.email_normalized=$1
 AND e.status IN ('waiting','notified') AND e.converted_at IS NULL AND e.unsubscribed_at IS NULL
 LIMIT 2`,[email])
 return rows.length===1
}
