// Fixed, sanitized error surface for the N1 reschedule tool.
// Runtime failures never print raw driver errors, stacks or connection strings.

export const EXCLUDED_COURSE_IDS = Object.freeze([17530, 17532])

export class N1Error extends Error {
  constructor(code, message) {
    super(message ?? MESSAGES[code] ?? MESSAGES.INTERNAL)
    this.name = 'N1Error'
    this.code = code
  }
}

const MESSAGES = Object.freeze({
  INVALID_DATE: 'date must be a real calendar date in YYYY-MM-DD form',
  INVALID_TIME: 'time must be HH:MM in 24-hour form',
  INVALID_INTRO: 'intro must be "YYYY-MM-DD HH:MM"',
  WALL_TIME_GAP: 'wall time does not exist in Asia/Jerusalem (DST gap)',
  WALL_TIME_AMBIGUOUS: 'wall time occurs twice in Asia/Jerusalem (DST overlap)',
  WALL_TIME_INVALID: 'wall time cannot be resolved in Asia/Jerusalem',
  UNKNOWN_FLAG: 'unknown command-line flag',
  FLAG_VALUE_MISSING: 'command-line flag needs a value',
  MODE_CONFLICT: 'command-line modes cannot be combined',
  INPUT_REQUIRED: '--start, --time and --intro are required for this mode',
  APPLY_GATES: 'apply needs --apply --confirm=HASH --plan=FILE and RESCHEDULE_ALLOW_APPLY=yes',
  APPLY_NOT_ALLOWED: 'RESCHEDULE_ALLOW_APPLY must be exactly yes',
  CONFIRM_MISMATCH: '--confirm does not match the saved plan hash',
  PLAN_INVALID: 'saved plan is not a valid N1 plan',
  PLAN_HASH_MISMATCH: 'saved plan hash does not match its contents',
  PLAN_TAMPERED: 'saved plan steps do not match a recomputation from its input, options and snapshot',
  PLAN_INPUT_MISMATCH: 'command-line schedule input does not match the saved plan',
  PLAN_BLOCKED: 'saved plan is blocked by missing data',
  PAST_SCHEDULE: 'apply refuses a schedule that is not entirely in the future',
  DB_URL_MISSING: 'DATABASE_URL is not set',
  DB_CONNECT_FAILED: 'database connection failed',
  DB_QUERY_FAILED: 'database query failed',
  DB_BEGIN_FAILED: 'database transaction could not start',
  DB_NOT_READ_ONLY: 'database transaction is not read-only',
  DB_ROLLBACK_FAILED: 'database transaction could not be rolled back',
  DB_COMMIT_FAILED: 'database transaction could not be committed',
  COURSE_NOT_FOUND: 'masa-banishima course was not found',
  COURSE_AMBIGUOUS: 'more than one course matched the slug',
  COURSE_EXCLUDED: 'the matching course is an excluded id',
  WRONG_COURSE: 'locked course does not match the saved plan',
  SNAPSHOT_MISMATCH: 'current rows do not match the saved plan snapshot',
  SNAPSHOT_MISSING_ROWS: 'current rows are missing rows from the saved plan snapshot',
  SNAPSHOT_EXTRA_ROWS: 'current rows contain rows absent from the saved plan snapshot',
  STALE_VALUES: 'current values changed since the saved plan snapshot',
  LESSON_MAP_INVALID: '--lesson-map must be day-1:ID,... with positive integer ids',
  LESSON_NOT_FOUND: 'mapped lesson does not exist in this course',
  LESSON_NOT_PUBLISHED: 'mapped lesson is not published',
  LESSON_NOT_RELEASED: 'mapped lesson is released after the computed day-N deadline',
  LESSON_LINK_CONFLICT: 'day-N already links a different lesson',
  SOURCE_NOT_ALLOWED: 'source file is outside the explicit allowlist',
  SOURCE_UNREADABLE: 'allowlisted source file could not be read',
  OUTPUT_INVALID: 'output path is invalid',
  UPDATE_OUT_OF_SCOPE: 'a planned update targets a table or column outside the allowlist',
  INTERNAL: 'unexpected failure (details suppressed)',
})

export function fail(code, message = MESSAGES[code] ?? 'operation refused') {
  throw new N1Error(code, message)
}

export function sanitizeError(error) {
  if (error instanceof N1Error) return {code: Object.hasOwn(MESSAGES, error.code) ? error.code : 'INTERNAL', message: MESSAGES[error.code] ?? MESSAGES.INTERNAL}
  return {code: 'INTERNAL', message: MESSAGES.INTERNAL}
}

export function formatError(error) {
  const safe = sanitizeError(error)
  return `N1-ERROR ${safe.code}: ${safe.message}`
}
