export const PLAYBACK_SAVE_INTERVAL_MS = 10_000

/** Position saves are throttled per lesson while playing; flushes bypass this. */
export function playbackSaveDue(lastSavedAt: number | null, now: number, interval = PLAYBACK_SAVE_INTERVAL_MS) {
  return lastSavedAt === null || now - lastSavedAt >= interval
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
