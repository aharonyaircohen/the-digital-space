import {renderEmail, firstName} from './render.ts'
import {noSimulationEnrollmentSql} from './simulation-exclusion.ts'
import { type Connection, type Pool } from '../database/transaction.ts'
import type { EmailConfig } from './config.ts'
import { unsubscribeUrl } from './links.ts'
import { type EmailProvider } from './provider.ts'
import { renderEnrollmentConfirmation } from './enrollment-confirmation.ts'
import { enrollmentConfirmationCourseSlug, enrollmentConfirmationSenderName, enrollmentConfirmationTemplateKey, enrollmentConfirmationType, isApprovedEnrollmentTemplate } from './policy.ts'
import { defaultWindowHours, isOpen, qualifies, windowEnd, type Timing, type Trigger } from './schedule.ts'
import { tryLockSuppressionAddressSql } from './normalize-address.ts'
import { emailProviderTimeoutMs } from './provider.ts'
import { activeSuppressionSql } from './suppression.ts'
import { closingSurveyHeld, isDailyEmailKey } from './held.ts'
import { contentIsVisible, courseContent, lessonContent, systemViewer, visibilitySql } from '../content/visibility.ts'

export const sendBatch = 200
export const maxSendAttempts = 3
export const stuckSendingMinutes = 15
// Brevo deduplicates a repeated idempotency key for 30 minutes. An admin may release an unknown
// delivery without confirming it was not delivered only while the retry can still reach Brevo inside
// that window; 5 minutes of margin cover the cron interval and clock skew.
export const dedupeWindowMinutes = 25
// A blocking advisory-lock wait could never finish while another session holds the address. Try-lock
// in short retries instead: stop when a delivery or resend deadline has passed, and cap the wait so
// a stalled address lock cannot hold the outbox run. A cap release returns the claim to a retryable
// state; recovery is only for rows left in 'sending'.
const addressLockRetryMs = 25
const defaultAddressLockWaitCapMs = emailProviderTimeoutMs + 5_000
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
export function retryDelaySeconds(attempts: number) {
  return 300 * attempts
}

type Template = {id: number; course_id: number; key: string; trigger: Trigger; send_at: Date | null; send_until: Date | null;
  not_before: Date | null; subject: string; body: string; cta_label: string | null; cta_url: string | null; course_title: string;
  course_slug: string; cohort_id?: number; logical_key?: string; requires_lesson_id?: number | null; survey_closing_enabled?: boolean | null}
type Candidate = {user_id: number; created_at: Date; email: string; name: string | null; send_id: number | null}
// Everything delivery uses comes from the claim statement, read at the moment the row was claimed.
type Claim = {id: number; attempts: number; idempotency_key: string; email: string; name: string | null; allowed: boolean;
  subject: string; body: string; cta_label: string | null; cta_url: string | null; course_title: string; course_id: number; course_slug: string; template_key: string; enrollment_created_at: Date; deadline: Date | null}
type Stats = {due: number; sent: number; failed: number; unknown: number; expired: number; skipped: number; released: number}
type SendOutcome = 'sent' | 'failed' | 'skipped' | 'expired' | 'unknown' | 'abandoned' | 'released'
export type EmailRunSummary = {disabled?: boolean; heldAsUnknown: number; templates: Record<string, Stats>; dryRun: boolean}

function timing(template: Template): Timing {
  return {trigger: template.trigger, sendAt: template.send_at, sendUntil: template.send_until, notBefore: template.not_before}
}

// Rechecked atomically when a delivery is claimed, using the database clock at that moment:
// the template is approved and its window open, the course is published, and the learner is
// active, enrolled, not revoked, not unsubscribed, not on the global suppression list, and (when set) allowlisted. $1 = template id,
// $2 = user id, $3 = allowlist or null.
const deadline = `COALESCE(t.send_until, CASE WHEN t.trigger='scheduled' THEN t.send_at + interval '${defaultWindowHours} hours' END, 'infinity'::timestamptz)`
const allowed = `($3::text[] IS NULL OR normalize_email_address(u.email) = ANY($3::text[]))`
const claimed = `normalize_email_address(u.email) AS email, u.name, ${allowed} AS allowed, t.subject, t.body, t.cta_label, t.cta_url, c.title AS course_title, c.id AS course_id, c.slug AS course_slug, t.key AS template_key,
  (SELECT e.created_at FROM enrollments e WHERE e.user_id=u.id AND e.course_id=c.id) AS enrollment_created_at,
  NULLIF(${deadline}, 'infinity'::timestamptz) AS deadline`
// Reads the claimed row's recipient and template in the same statement as the claim. Within one
// statement every subquery sees the same snapshot, so these are the values the claim rechecked.
const fromClaim = `SELECT k.id, k.attempts, k.idempotency_key, ${claimed}
  FROM k JOIN course_emails t ON t.id=k.course_email_id JOIN courses c ON c.id=t.course_id JOIN users u ON u.id=k.user_id`
// Skipping suppressed addresses is an outbox-job change; deploying this requires an outbox deploy.
const notSuppressed = activeSuppressionSql('u.email')
// Static system-job visibility fragments: systemViewer carries no dynamic per-user capability, so
// a private empty parameters array is safe (visibilitySql PR1 emits only static literals).
const coursePublished = visibilitySql(courseContent, { alias: 'c', parameters: [] }, systemViewer)
const lessonReleasedAtClaim = visibilitySql(lessonContent, { alias: 'l', clock: 'clock_timestamp()', parameters: [] }, systemViewer)
export const eligible = `
  FROM course_emails t
  JOIN courses c ON c.id=t.course_id AND c.slug=$5 AND ${coursePublished}
  JOIN enrollments e ON e.course_id=t.course_id AND e.user_id=$2 AND e.revoked_at IS NULL AND e.emails_unsubscribed_at IS NULL
  JOIN users u ON u.id=e.user_id AND u.role='learner' AND NOT u.disabled
  WHERE t.id=$1 AND t.status='approved' AND t.key=$6 AND (c.slug='masa-banishima' OR t.trigger='enrollment')
    AND (c.slug<>'masa-banishima' OR masa_email_ready(t.id,u.id,NULL))
    AND (t.trigger='enrollment' OR t.send_at <= clock_timestamp())
    AND clock_timestamp() < ${deadline}
    AND e.created_at < ${deadline}
    AND e.created_at >= $4::timestamptz
    AND (t.trigger<>'enrollment' OR t.not_before IS NULL OR e.created_at >= t.not_before)
    AND ${allowed}
    AND ${noSimulationEnrollmentSql()}
    AND ${notSuppressed}
    AND (t.requires_lesson_id IS NULL OR EXISTS (
      SELECT 1 FROM lessons l
      WHERE l.id = t.requires_lesson_id
        AND l.course_id = t.course_id
        AND (${lessonReleasedAtClaim})
    ))
    AND NOT (COALESCE((SELECT logical_key FROM email_cohort_templates WHERE template_id=t.id),t.key) ~ '^day-[1-9][0-9]*$' AND t.requires_lesson_id IS NULL)
    AND (COALESCE((SELECT logical_key FROM email_cohort_templates WHERE template_id=t.id),t.key) <> 'closing-survey' OR c.survey_closing_enabled IS TRUE)`

// Legacy Masa rows remain untouched. Only post-cutoff, explicitly bound work may recover.
const recoverableSend = `(course_id NOT IN (SELECT id FROM courses WHERE slug='masa-banishima') OR EXISTS (
 SELECT 1 FROM email_cohort_sends binding WHERE binding.send_id=email_sends.id
 AND email_sends.created_at>=masa_email_cutoff(binding.cohort_id)))`

// A row left in 'sending' means the process died mid-delivery; the provider may have sent it.
export async function holdInterruptedSends(pool: Pool) {
  const {rowCount} = await pool.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error='interrupted', updated_at=now()
    WHERE ${recoverableSend} AND status='sending' AND updated_at < now() - interval '${stuckSendingMinutes} minutes'`)
  // An unconfirmed admin resend that did not go out while Brevo could still deduplicate it is
  // ambiguous again: hold it until an admin confirms the original was not delivered.
  const {rowCount: lapsed} = await pool.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error='resend_window_passed', updated_at=now()
    WHERE ${recoverableSend} AND status='failed' AND dedupe_until IS NOT NULL AND dedupe_until <= now()`)
  return (rowCount ?? 0) + (lapsed ?? 0)
}

// Takes the per-address lock without an unbounded wait. Every attempt is its own transaction:
// pg_try_advisory_xact_lock releases automatically when a failed attempt commits. The lock is held
// only for the synchronous work callback (final ownership read, deadline checks, provider send and
// status write). While waiting, all checks and ownership-guarded updates run on the same checked-out
// connection so a one-connection pool cannot deadlock.
async function withAddressLock(pool: Pool, claim: Pick<Claim, 'id' | 'attempts' | 'idempotency_key' | 'email' | 'deadline'>,
  clock: () => Date, lockWaitCapMs: number, work: (connection: Connection) => Promise<SendOutcome>): Promise<SendOutcome> {
  const connection = await pool.connect()
  const ownedClaim = `WHERE id=$1 AND status='sending' AND attempts=$2 AND idempotency_key=$3`
  const claimToken = [claim.id, claim.attempts, claim.idempotency_key] as const
  const checkWhileWaiting = async (): Promise<SendOutcome | null> => {
    if (claim.deadline && clock() >= claim.deadline) {
      const {rowCount} = await connection.query(`UPDATE email_sends SET status='expired', last_error='window_closed', updated_at=now()
        ${ownedClaim}`, [...claimToken])
      return (rowCount ?? 0) > 0 ? 'expired' : 'abandoned'
    }
    const {rows: [waiting]} = await connection.query<{dedupe_until: Date | null}>(
      `SELECT dedupe_until FROM email_sends ${ownedClaim}`, [...claimToken])
    if (!waiting) return 'abandoned'
    if (waiting.dedupe_until && clock() >= waiting.dedupe_until) {
      const {rowCount} = await connection.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error='resend_window_passed', updated_at=now()
        ${ownedClaim}`, [...claimToken])
      return (rowCount ?? 0) > 0 ? 'unknown' : 'abandoned'
    }
    return null
  }
  try {
    const started = Date.now()
    while (true) {
      const stopped = await checkWhileWaiting()
      if (stopped) return stopped
      if (Date.now() - started >= lockWaitCapMs) {
        const {rowCount} = await connection.query(`UPDATE email_sends SET status='failed', attempts=attempts-1, next_attempt_at=now(), last_error='address_lock_timeout', updated_at=now()
          ${ownedClaim}`, [...claimToken])
        return (rowCount ?? 0) > 0 ? 'released' : 'abandoned'
      }
      await connection.query('BEGIN')
      try {
        const {rows: [lock]} = await connection.query<{locked: boolean}>(tryLockSuppressionAddressSql, [claim.email])
        if (!lock?.locked) {
          await connection.query('COMMIT')
          const missed = await checkWhileWaiting()
          if (missed) return missed
          if (Date.now() - started >= lockWaitCapMs) {
            const {rowCount} = await connection.query(`UPDATE email_sends SET status='failed', attempts=attempts-1, next_attempt_at=now(), last_error='address_lock_timeout', updated_at=now()
              ${ownedClaim}`, [...claimToken])
            return (rowCount ?? 0) > 0 ? 'released' : 'abandoned'
          }
          await sleep(addressLockRetryMs)
          continue
        }
        const outcome = await work(connection)
        await connection.query('COMMIT')
        return outcome
      } catch (error) {
        await connection.query('ROLLBACK').catch(() => {})
        throw error
      }
    }
  } finally {
    connection.release()
  }
}

// Sends every approved, open course email to each eligible enrollment at most once. The
// (course_email_id, user_id) unique index is the idempotency key. A row is committed as 'sending'
// before the provider call; an ambiguous outcome is held as 'unknown' for an admin, never resent.
export type WorkEmailsHooks = {
  // Tests use this to enter the window after a row is claimed as 'sending' and
  // before the per-address suppression lock is taken.
  afterClaim?: (claim: {id: number; email: string}) => Promise<void>
  // Tests shorten the lock wait so cap paths finish quickly. Production uses the default.
  lockWaitCapMs?: number
  // Optional mutable summary object that accumulates counters as work progresses.
  // If provided, workEmails mutates this same object so a failure partway through
  // still records the work completed so far (including dryRun).
  summary?: EmailRunSummary
}

export async function workEmails(pool: Pool, config: EmailConfig, provider: EmailProvider, now = new Date(),
  clock: () => Date = () => new Date(), hooks: WorkEmailsHooks = {}): Promise<EmailRunSummary> {
  const summary = hooks.summary ?? {templates: {}, dryRun: provider.dryRun, heldAsUnknown: 0}
  // Ensure dryRun reflects the provider at call time so a throw leaves it set correctly.
  summary.dryRun = provider.dryRun
  summary.templates = summary.templates ?? {}
  const lockWaitCapMs = hooks.lockWaitCapMs ?? defaultAddressLockWaitCapMs
  if (!config.enabled || !config.serverURL || !config.linkSecret) return {...summary, disabled: true}
  const confirmationEnabled = config.allowedTypes?.length === 1 && config.allowedTypes[0] === enrollmentConfirmationType && config.enrollmentCutoff instanceof Date && Number.isFinite(config.enrollmentCutoff.getTime())
  if (!config.masaEnabled && (config.allowedTypes?.length !== 1 || config.allowedTypes[0] !== enrollmentConfirmationType || !(config.enrollmentCutoff instanceof Date) || !Number.isFinite(config.enrollmentCutoff.getTime()))) return {...summary, disabled: true}
  const {serverURL, linkSecret} = config
  if (!provider.dryRun) summary.heldAsUnknown = await holdInterruptedSends(pool)
  const {rows: templates} = await pool.query<Template>(`
    SELECT t.id, t.course_id, t.key, t.trigger, t.send_at, t.send_until, t.not_before, t.subject, t.body,
      t.cta_label, t.cta_url, c.title AS course_title, c.slug AS course_slug, t.requires_lesson_id, c.survey_closing_enabled, b.cohort_id, b.logical_key
    FROM course_emails t JOIN courses c ON c.id=t.course_id LEFT JOIN email_cohort_templates b ON b.template_id=t.id
    WHERE t.status='approved' AND ${coursePublished} AND (
      (${confirmationEnabled ? 'TRUE' : 'FALSE'} AND t.key='${enrollmentConfirmationTemplateKey}' AND c.slug='${enrollmentConfirmationCourseSlug}' AND t.trigger='enrollment') OR
      (${config.masaEnabled === true ? 'TRUE' : 'FALSE'} AND c.slug='masa-banishima' AND b.template_id IS NOT NULL))
    ORDER BY t.send_at NULLS FIRST, t.id`)
  let remaining = sendBatch
  for (const template of templates) {
    if (remaining <= 0) break
    const masa = template.course_slug === 'masa-banishima' && config.masaEnabled === true && !!template.cohort_id
    if (!masa && (!isApprovedEnrollmentTemplate(template.key, template.course_slug) || template.trigger !== 'enrollment')) continue
    const cutoff = masa ? (await pool.query<{cutoff: Date}>('SELECT masa_email_cutoff($1) AS cutoff', [template.cohort_id])).rows[0]?.cutoff : config.enrollmentCutoff
    if (!(cutoff instanceof Date)) continue
    const logicalKey = template.logical_key ?? template.key
    const when = timing(template)
    if (!isOpen(when, now)) continue

    // The closing survey email must never lead a learner to a closed survey:
    // hold it until the course's closing survey toggle is explicitly active.
    // The claim statement rechecks the same condition atomically.
    if (closingSurveyHeld({...template, key: logicalKey}, template.survey_closing_enabled)) continue

    // --- lesson-release gate for all templates with requires_lesson_id ---
    // Templates whose key matches /^day-[1-9]\d*$/ need a released lesson
    // in the same course before they may send. If no linked lesson exists
    // the email is held and the job will try again on the next cron tick.
    // Templates with requires_lesson_id set (any key) also wait for that
    // specific lesson to be released in the same course. Other templates
    // without requires_lesson_id and without a day-N key are unaffected.
    if (template.requires_lesson_id != null) {
      const lessonId = template.requires_lesson_id
      const {rows: [lesson]} = await pool.query<{id: number; course_id: number; state: string; publish_at: string | null}>(
        `SELECT l.id, l.course_id, l.state, l.publish_at FROM lessons l WHERE l.id = $1 AND l.course_id = $2`,
        [lessonId, template.course_id]
      )
      if (!lesson || !contentIsVisible(lessonContent, { state: lesson.state, publish_at: lesson.publish_at }, now, systemViewer)) {
        // Lesson not released yet (draft, future publish_at, or missing); HOLD.
        continue
      }
    } else if (isDailyEmailKey(logicalKey)) {
      // No requires_lesson_id set + day-N key → treat recording as missing → HOLD
      continue
    }
    // Other templates (welcome, reminder, surveys without requires_lesson_id) are unaffected
    const stats: Stats = {due: 0, sent: 0, failed: 0, unknown: 0, expired: 0, skipped: 0, released: 0}
    summary.templates[`${template.course_id}:${template.key}`] = stats
    const end = windowEnd(when)
    const {rows: candidates} = await pool.query<Candidate>(`
      SELECT e.user_id, e.created_at, u.email, u.name, s.id AS send_id
      FROM enrollments e JOIN users u ON u.id=e.user_id
      LEFT JOIN email_sends s ON s.course_email_id=$1 AND s.user_id=e.user_id
      WHERE e.course_id=$2 AND e.revoked_at IS NULL AND e.emails_unsubscribed_at IS NULL
        AND u.role='learner' AND NOT u.disabled
        AND (s.id IS NULL OR (s.status='failed' AND s.attempts < $3 AND s.next_attempt_at <= GREATEST($4::timestamptz, clock_timestamp())))
        AND ($5::timestamptz IS NULL OR e.created_at >= $5)
        AND ($6::timestamptz IS NULL OR e.created_at < $6)
        AND ($8::text[] IS NULL OR normalize_email_address(u.email) = ANY($8::text[]))
        AND e.created_at >= $9::timestamptz
        AND ${noSimulationEnrollmentSql()}
        AND ${masa ? 'masa_email_ready($1,u.id,s.id)' : 'TRUE'}
        AND ${notSuppressed}
      ORDER BY e.created_at, e.user_id LIMIT $7`,
    [template.id, template.course_id, maxSendAttempts, now, template.trigger === 'enrollment' ? template.not_before : null, end, remaining, config.allowlist, cutoff])
    for (const candidate of candidates) {
      if (candidate.created_at < cutoff) continue
      if (!qualifies(when, candidate.created_at, now)) continue
      stats.due++
      if (provider.dryRun) {
        renderEnrollmentConfirmation({firstName: candidate.name, origin: serverURL, courseId: template.course_id})
        continue
      }
      // The claim rechecks eligibility, approval, the window and the allowlist, and returns the
      // recipient, template content and deadline as they are now. Delivery uses only those values.
      const {rows: [claim]} = candidate.send_id === null
        ? await pool.query<Claim>(`
          WITH k AS (
            INSERT INTO email_sends(course_email_id, user_id, course_id, status, attempts, next_attempt_at, first_attempted_at)
            SELECT t.id, e.user_id, t.course_id, 'sending', 1, now(), now() ${eligible}
            ON CONFLICT (course_email_id, user_id) DO NOTHING RETURNING id, attempts, idempotency_key, course_email_id, user_id)
          ${fromClaim}`,
        [template.id, candidate.user_id, config.allowlist, cutoff, template.course_slug, template.key])
        : await pool.query<Claim>(`
          WITH k AS (
            UPDATE email_sends s SET status='sending', attempts=s.attempts+1, first_attempted_at=COALESCE(s.first_attempted_at, now()), updated_at=now()
            WHERE s.id=$7 AND s.course_email_id=$1 AND s.user_id=$2 AND s.status='failed' AND s.attempts < $8
              AND s.next_attempt_at <= clock_timestamp() AND (s.dedupe_until IS NULL OR clock_timestamp() < s.dedupe_until)
              AND EXISTS (SELECT 1 ${eligible})
              AND (${masa ? 'masa_email_ready($1,$2,s.id)' : 'TRUE'})
            RETURNING id, attempts, idempotency_key, course_email_id, user_id)
          ${fromClaim}`,
        [template.id, candidate.user_id, config.allowlist, cutoff, template.course_slug, template.key, candidate.send_id, maxSendAttempts])
      if (!claim) continue
      remaining--
      if (!claim.allowed) {
        stats.skipped++
        await pool.query(`UPDATE email_sends SET status='failed', attempts=attempts-1, last_error='blocked_at_claim', next_attempt_at=now(), updated_at=now()
          WHERE id=$1`, [claim.id])
        continue
      }
      if (claim.deadline && clock() >= claim.deadline) {
        stats.expired++
        await pool.query(`UPDATE email_sends SET status='expired', last_error='window_closed', updated_at=now() WHERE id=$1`, [claim.id])
        continue
      }
      const link = unsubscribeUrl(serverURL, linkSecret, candidate.user_id, claim.course_id)
      const rendered = masa ? renderEmail({subject: claim.subject, body: claim.body, ctaLabel: claim.cta_label, ctaUrl: claim.cta_url}, {firstName: firstName(claim.name), courseTitle: claim.course_title, courseUrl: `${serverURL}/learn/${claim.course_id}`, unsubscribeUrl: link}) : renderEnrollmentConfirmation({firstName: claim.name, origin: serverURL, courseId: claim.course_id})
      if (hooks.afterClaim) await hooks.afterClaim(claim)
      // Re-check suppression under the same per-address advisory lock that addSuppression
      // takes, so a suppression that commits after the claim either waits for this send
      // to finish or is visible here and the delivery is marked skipped. The transaction
      // (and therefore the lock) stays open during provider.send(); it is bounded by the
      // provider abort of 15 seconds (emailProviderTimeoutMs) plus the status write.
      const outcome = await withAddressLock(pool, claim, clock, lockWaitCapMs, async db => {
          // Ownership is the claim id plus its status and attempt number. A recovery that ran
          // while we waited for the lock changed one of those, so leave its result untouched.
          const {rows: [owned]} = await db.query<{dedupe_until: Date | null}>(
            `SELECT dedupe_until FROM email_sends
             WHERE id=$1 AND status='sending' AND attempts=$2 AND idempotency_key=$3 FOR UPDATE`,
            [claim.id, claim.attempts, claim.idempotency_key],
          )
          if (!owned) return 'abandoned' as const
          if (masa) {
            await db.query('SELECT pg_advisory_xact_lock(2026123015,$1)', [claim.course_id])
            const {rows: ready} = await db.query(`SELECT 1 ${eligible} AND masa_email_ready($1,$2,$7)`, [template.id, candidate.user_id, config.allowlist, cutoff, template.course_slug, template.key, claim.id])
            if (!ready.length) {
              await db.query("UPDATE email_sends SET status='failed', attempts=attempts-1, next_attempt_at=now(), last_error='masa_gate_closed', updated_at=now() WHERE id=$1", [claim.id])
              return 'released' as const
            }
          }
          const {rows: suppressedRows} = await db.query(
            `SELECT 1 FROM email_suppressions WHERE cleared_at IS NULL AND email = normalize_email_address($1) LIMIT 1`,
            [claim.email],
          )
          if (suppressedRows.length) {
            await db.query(`UPDATE email_sends SET status='skipped', last_error='suppressed', updated_at=now() WHERE id=$1`, [claim.id])
            return 'skipped' as const
          }
          const {rows: simulationSafe} = await db.query(
            `SELECT 1 WHERE ${noSimulationEnrollmentSql('$1', '$2')}`, [claim.course_id, candidate.user_id])
          if (!simulationSafe.length) {
            await db.query(`UPDATE email_sends SET status='skipped', last_error='simulation_enrollment', updated_at=now() WHERE id=$1`, [claim.id])
            return 'skipped' as const
          }
          // Both deadlines are rechecked after the final read, which can wait for the lock.
          if (claim.deadline && clock() >= claim.deadline) {
            await db.query(`UPDATE email_sends SET status='expired', last_error='window_closed', updated_at=now() WHERE id=$1`, [claim.id])
            return 'expired' as const
          }
          if (owned.dedupe_until && clock() >= owned.dedupe_until) {
            await db.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error='resend_window_passed', updated_at=now() WHERE id=$1`, [claim.id])
            return 'unknown' as const
          }
          const result = await provider.send({...rendered, to: {email: claim.email, name: claim.name ?? ''},
            unsubscribeUrl: link, tags: ['course-' + claim.course_id, claim.template_key], idempotencyKey: claim.idempotency_key,
            templateKey: template.key, senderName: enrollmentConfirmationSenderName,
            emailPolicy: {type: masa ? 'masa-course' : enrollmentConfirmationType, ...(masa ? {cohortId: template.cohort_id} : {}), courseSlug: claim.course_slug,
              templateKey: claim.template_key, enrollmentCreatedAt: claim.enrollment_created_at, render: {firstName: claim.name, courseId: claim.course_id}}})
          if (result.ok) {
            await db.query(`UPDATE email_sends SET status='sent', sent_at=now(), provider_message_id=$2, last_error=$3, updated_at=now() WHERE id=$1`,
              [claim.id, result.messageId, result.note ?? null])
            return 'sent' as const
          }
          if (result.outcome === 'unknown') {
            await db.query(`UPDATE email_sends SET status='unknown', delivery_uncertain=true, last_error=$2, updated_at=now() WHERE id=$1`, [claim.id, result.code])
            return 'unknown' as const
          }
          const dead = result.outcome === 'rejected' || claim.attempts >= maxSendAttempts
          await db.query(`UPDATE email_sends SET status=$2, last_error=$3, next_attempt_at=now()+($4 * interval '1 second'), updated_at=now() WHERE id=$1`,
            [claim.id, dead ? 'dead' : 'failed', result.code, retryDelaySeconds(claim.attempts)])
          return 'failed' as const
        },
      )
      if (outcome === 'skipped') stats.skipped++
      else if (outcome === 'sent') stats.sent++
      else if (outcome === 'unknown') stats.unknown++
      else if (outcome === 'expired') stats.expired++
      else if (outcome === 'failed') stats.failed++
      else if (outcome === 'released') stats.released++
      // 'abandoned' leaves the row as recovery or the next run found it.
      if (remaining <= 0) break
    }
  }
  return summary
}

// Admin reconciliation for held deliveries. 'sent' records a delivery confirmed in the provider log.
// 'resend' releases it for one more attempt with the same idempotency key. Releasing an 'unknown'
// delivery needs the admin's confirmation that the Brevo log shows it was NOT delivered, unless Brevo
// can still deduplicate the key (within dedupeWindowMinutes of the first attempt); such an unconfirmed
// release lapses back to 'unknown' if it is not retried inside that window. delivery_uncertain is set
// whenever a row becomes 'unknown' and survives later retry failures: a 'dead' row whose original
// delivery is still unresolved is not safe, so it needs the same confirmation outside the window.
// Only 'sent' or a confirmed resend clears it. Every resolution records
// the admin and the time. A 'dead' row without delivery_uncertain was refused by the provider every
// time, so it needs no confirmation.
export type Resolution = {resolution: 'sent' | 'resend'; adminId: number; confirmedNotDelivered?: boolean}
export type ResolveResult = 'resolved' | 'unchanged' | 'confirmation_required'
export async function resolveEmailSend(pool: Pool, id: number, {resolution, adminId, confirmedNotDelivered = false}: Resolution): Promise<ResolveResult> {
  if (resolution === 'sent') {
    const {rowCount} = await pool.query(`UPDATE email_sends SET status='sent', sent_at=COALESCE(sent_at, now()), last_error='confirmed_by_admin',
      delivery_uncertain=false, resolved_by_id=$2, resolved_at=now(), updated_at=now() WHERE id=$1 AND status IN ('unknown','dead') AND ${recoverableSend}`, [id, adminId])
    return (rowCount ?? 0) > 0 ? 'resolved' : 'unchanged'
  }
  const window = `s.first_attempted_at + interval '${dedupeWindowMinutes} minutes'`
  const {rows: [row]} = await pool.query<{released: boolean; held: boolean}>(`
    WITH target AS (SELECT id, status, delivery_uncertain OR status='unknown' AS uncertain FROM email_sends WHERE id=$1 AND status IN ('unknown','dead') AND ${recoverableSend} FOR UPDATE),
    released AS (
      UPDATE email_sends s SET status='failed', attempts=0, next_attempt_at=now(), last_error='released_by_admin',
        resolved_by_id=$2, resolved_at=now(), resend_confirmed_not_delivered=$3,
        delivery_uncertain=target.uncertain AND NOT $3,
        dedupe_until=CASE WHEN target.uncertain AND NOT $3 THEN ${window} END, updated_at=now()
      FROM target WHERE s.id=target.id
        AND (NOT target.uncertain OR $3 OR (s.first_attempted_at IS NOT NULL AND now() < ${window}))
      RETURNING s.id)
    SELECT EXISTS (SELECT 1 FROM released) AS released, EXISTS (SELECT 1 FROM target) AS held`, [id, adminId, confirmedNotDelivered])
  return row.released ? 'resolved' : row.held ? 'confirmation_required' : 'unchanged'
}

type HealthReader = {query: (text: string) => Promise<{rows: Array<{unknown: number; stuck: number}>}>}
export async function emailHealth(db: HealthReader) {
  const {rows: [row]} = await db.query(`
    SELECT count(*) FILTER (WHERE status='unknown' OR (status='dead' AND delivery_uncertain))::int AS unknown,
      count(*) FILTER (WHERE status='sending' AND updated_at < now() - interval '${stuckSendingMinutes} minutes')::int AS stuck
    FROM email_sends`)
  return row
}

export async function unsubscribeEnrollment(pool: Pool, userId: number, courseId: number) {
  const {rowCount} = await pool.query(`UPDATE enrollments SET emails_unsubscribed_at=now(), updated_at=now()
    WHERE user_id=$1 AND course_id=$2 AND emails_unsubscribed_at IS NULL`, [userId, courseId])
  return (rowCount ?? 0) > 0
}
