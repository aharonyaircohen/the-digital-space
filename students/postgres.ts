import { inTransaction, type Connection, type Pool } from '../database/transaction.ts'
import { createEnrollStudent, StudentInputError, type StudentInput, type StudentRepository, type StudentWrite } from './enroll.ts'

export function studentRepository(db: Pick<Connection, 'query'>, write: boolean): StudentRepository {
  const columns = `id, role, disabled, email, name, coalesce(source,'manual') AS source, phone, coalesce(marketing_consent,false) AS "marketingConsent",
    marketing_consent_at AS "marketingConsentAt", external_ids_smoove_id, external_ids_brevo_id, external_ids_payment_customer_id`
  async function find(where: string, value: string, duplicateError: string) {
    const {rows} = await db.query(`SELECT ${columns} FROM users WHERE ${where} LIMIT 2 ${write ? 'FOR UPDATE' : ''}`, [value])
    if (rows.length > 1) throw new StudentInputError(duplicateError)
    const row = rows[0]
    return row && {...row, marketingConsentAt: row.marketingConsentAt?.toISOString() ?? null, externalIds: {
      smooveId: row.external_ids_smoove_id, brevoId: row.external_ids_brevo_id, paymentCustomerId: row.external_ids_payment_customer_id,
    }}
  }
  return {
    async lockSmoove() {
      if (write) await db.query('SELECT pg_advisory_xact_lock(167832944, 173680452)')
    },
    async findByEmail(email) {
      if (write) await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['student-email:' + email])
      return find('lower(btrim(email))=$1', email, 'לאימייל יש יותר מחשבון אחד.')
    },
    findBySmooveId(id) {
      return find('external_ids_smoove_id=$1', id, 'מזהה Smoove מופיע ביותר מחשבון אחד.')
    },
    async findCourseIds(ids) {
      const {rows} = await db.query('SELECT id FROM courses WHERE id=ANY($1::int[])', [ids])
      return rows.map(row => row.id)
    },
    async enrollmentIds(id) {
      const {rows} = await db.query('SELECT course_id FROM enrollments WHERE user_id=$1 AND revoked_at IS NULL', [id])
      return rows.map(row => row.course_id)
    },
    async saveStudent(id, student: StudentWrite) {
      const {email, name, source, phone, marketingConsent, marketingConsentAt, externalIds} = student
      const data = [name, source, phone, marketingConsent, marketingConsentAt,
        externalIds.smooveId ?? null, externalIds.brevoId ?? null, externalIds.paymentCustomerId ?? null]
      if (id !== undefined) {
        await db.query(`UPDATE users SET name=$1, source=$2, phone=$3, marketing_consent=$4, marketing_consent_at=$5,
          external_ids_smoove_id=$6, external_ids_brevo_id=$7, external_ids_payment_customer_id=$8, updated_at=now() WHERE id=$9`, [...data, id])
        return id
      }
      const {rows} = await db.query(`INSERT INTO users(name, source, phone, marketing_consent, marketing_consent_at,
        external_ids_smoove_id, external_ids_brevo_id, external_ids_payment_customer_id, email, role)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'learner') RETURNING id`, [...data, email])
      return rows[0].id
    },
    async addEnrollments(id, ids) {
      const {rows} = await db.query(`INSERT INTO enrollments(user_id, course_id)
        SELECT $1, unnest($2::int[]) ON CONFLICT (course_id,user_id) DO UPDATE SET revoked_at=NULL,revoked_reason=NULL,updated_at=now() WHERE enrollments.revoked_at IS NOT NULL RETURNING course_id`, [id, ids])
      return rows.map(row => row.course_id)
    },
  }
}

export function enrollStudent(pool: Pool, input: StudentInput) {
  return inTransaction(pool, connection => createEnrollStudent(studentRepository(connection, true))(input))
}
