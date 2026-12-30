import { type MigrateUpArgs, type MigrateDownArgs, sql } from '@payloadcms/db-postgres'
import { enrollmentConfirmationBody, enrollmentConfirmationCourseSlug, enrollmentConfirmationSubject, enrollmentConfirmationTemplateKey } from '../emails/policy.ts'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Additive and idempotent: a fresh database without the approved course gets no row.
  // The worker renders code-pinned approved copy; this row supplies the course/template key
  // and the unique (course_id, key) target used by email_sends deduplication.
  await db.execute(sql`
    INSERT INTO course_emails (course_id, key, title, status, trigger, subject, body, cta_label, cta_url, updated_at, created_at)
    SELECT c.id, ${enrollmentConfirmationTemplateKey}, ${'Enrollment confirmation'}, 'approved'::"enum_course_emails_status", 'enrollment'::"enum_course_emails_trigger",
      ${enrollmentConfirmationSubject}, ${enrollmentConfirmationBody}, NULL, NULL, now(), now()
    FROM courses c
    WHERE c.slug = ${enrollmentConfirmationCourseSlug}
    ON CONFLICT (course_id, key) DO NOTHING
  `)
}

export async function down(args: MigrateDownArgs): Promise<void> {
  void args
  // Forward-only: deleting the template could orphan send history or hide a sent policy record.
}
