export const PLAYBACK_SAVE_INTERVAL_MS = 10_000

/** Position saves are throttled per lesson while playing; flushes bypass this. */
export function playbackSaveDue(lastSavedAt: number | null, now: number, interval = PLAYBACK_SAVE_INTERVAL_MS) {
  return lastSavedAt === null || now - lastSavedAt >= interval
}

/** Capture timestamps order saves by when the player read the position, not by arrival. */
export function normalizeCapturedAt(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const millis = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(millis)) return null
  const date = new Date(millis)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** A client clock may lead the server slightly; never trust a larger future gap. */
export const CAPTURE_CLOCK_SKEW_MS = 30_000

/**
 * Validate a capture time and clamp only times further than the allowed skew
 * ahead of the server clock. Past times stay untouched so stale saves can still
 * be ordered and ignored; invalid values stay null for the endpoint's 400 path.
 */
export function clampCapturedAt(value: unknown, now: number): string | null {
  const captured = normalizeCapturedAt(value)
  if (captured === null) return null
  const limit = now + CAPTURE_CLOCK_SKEW_MS
  return Date.parse(captured) > limit ? new Date(now).toISOString() : captured
}

/** Keep each client capture strictly newer, even when two saves share a millisecond. */
export function nextCaptureTimestamp(previous: number | null, now: number) {
  return previous !== null && now <= previous ? previous + 1 : now
}

/** Replace one lesson's in-memory position without disturbing the others. */
export function rememberPlaybackPosition(
  positions: Readonly<Record<number, number>>, lessonId: number, seconds: number,
) {
  return positions[lessonId] === seconds ? positions : {...positions, [lessonId]: seconds}
}

export const AUTO_NEXT_SECONDS = 6

export function autoNextDeadline(now: number) {
  return now + AUTO_NEXT_SECONDS * 1000
}

/** Whole seconds left, rounded up, never negative. */
export function autoNextRemaining(deadline: number, now: number) {
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}

export function autoNextReady(deadline: number, now: number, cancelled: boolean) {
  return !cancelled && now >= deadline
}

/** A next lesson opens a six-second cancel window; the last lesson has none. */
export function autoNextPlan(hasNext: boolean, now: number) {
  return hasNext ? {deadline: autoNextDeadline(now)} : null
}
