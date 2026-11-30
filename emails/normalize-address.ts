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

// Same body as migrations/20261130_012000_email_suppressions.ts. Local schema-push
// databases never run that migration, so Payload onInit applies this too.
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

export async function ensureNormalizeEmailAddressFunction(db: {query: (text: string) => Promise<unknown>}) {
  await db.query(createNormalizeEmailAddressFunctionSql)
}
