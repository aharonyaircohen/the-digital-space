// Must stay identical to the SQL function normalize_email_address in
// migrations/20261130_012000_email_suppressions.ts: strip only leading/trailing ASCII
// whitespace (space, tab, LF, CR, FF, VT), then lowercase only ASCII A-Z. Non-ASCII
// characters are left untouched so JS and SQL cannot diverge on Unicode letters or spaces.
const emailEdgeWhitespace = /^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g
const asciiUppercase = /[A-Z]/g

export function normalizeEmailAddress(value: string | null | undefined): string {
  if (typeof value !== 'string') return ''
  return value.replace(emailEdgeWhitespace, '')
    .replace(asciiUppercase, letter => String.fromCharCode(letter.charCodeAt(0) + 32))
}

// Dedicated advisory-lock namespace so per-address locks do not collide with test-send (20261130).
export const suppressionLockNamespace = 2026113012

export const lockSuppressionAddressSql =
  `SELECT pg_advisory_xact_lock(${suppressionLockNamespace}::int, hashtext(normalize_email_address($1)))`

// The worker retries this instead of blocking forever; it only holds the lock when it returns true.
export const tryLockSuppressionAddressSql =
  `SELECT pg_try_advisory_xact_lock(${suppressionLockNamespace}::int, hashtext(normalize_email_address($1))) AS locked`

// Single source of truth for the SQL installed by the migration and by local schema-push bootstrap.
// Same body as normalizeEmailAddress above.
export const createNormalizeEmailAddressFunctionSql = `
  CREATE OR REPLACE FUNCTION normalize_email_address(value text)
  RETURNS text
  LANGUAGE sql
  IMMUTABLE
  PARALLEL SAFE
  STRICT
  AS $normalize_email_address$
    SELECT translate(regexp_replace(value,
      '^[ ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11) || ']+|[ ' || chr(9) || chr(10) || chr(13) || chr(12) || chr(11) || ']+$',
      '', 'g'),
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
  $normalize_email_address$;
`

// Every insert/update takes the same per-address advisory lock as addSuppression, so collection
// creates and raw SQL cannot race a send or another suppression. The trigger also stores the
// canonical address used for lookup, locking, and dispatch.
export const createSuppressionAddressLockSql = `
  CREATE OR REPLACE FUNCTION lock_email_suppression_address()
  RETURNS trigger
  LANGUAGE plpgsql
  AS $lock_email_suppression_address$
  BEGIN
    NEW.email := normalize_email_address(NEW.email);
    PERFORM pg_advisory_xact_lock(${suppressionLockNamespace}::int, hashtext(NEW.email));
    RETURN NEW;
  END;
  $lock_email_suppression_address$;

  DROP TRIGGER IF EXISTS "email_suppressions_lock_address" ON "email_suppressions";
  CREATE TRIGGER "email_suppressions_lock_address"
    BEFORE INSERT OR UPDATE ON "email_suppressions"
    FOR EACH ROW EXECUTE FUNCTION lock_email_suppression_address();
`

export async function ensureEmailSuppressionSql(db: {query: (text: string) => Promise<unknown>}) {
  await db.query(createNormalizeEmailAddressFunctionSql)
  await db.query(createSuppressionAddressLockSql)
}
