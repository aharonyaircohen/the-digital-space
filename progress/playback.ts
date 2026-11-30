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

/** Keep each client capture strictly newer, even when two saves share a millisecond. */
export function nextCaptureTimestamp(previous: number | null, now: number) {
  return previous !== null && now <= previous ? previous + 1 : now
}

/** Share the playback clock across player remounts in the course. */
export function createPlaybackCaptureClock() {
  let lastCapturedAt: number | null = null
  let lastAcceptedAt: number | null = null
  let lastPersistedCapturedAt: number | null = null
  let lastServerNow: number | null = null
  let offset = 0

  return {
    capture(now: number) {
      lastCapturedAt = nextCaptureTimestamp(lastCapturedAt, now + offset)
      return lastCapturedAt
    },
    sync(serverNow: unknown, now: number, persistedCapturedAt: unknown) {
      if (typeof serverNow !== 'number' || !Number.isSafeInteger(serverNow)) return

      // If the last captured timestamp is too far ahead of the server (beyond allowed skew),
      // it was rejected by the server. We must rebase even if serverNow hasn't advanced.
      const captureTooFarAhead = lastCapturedAt !== null && lastCapturedAt > serverNow + CAPTURE_CLOCK_SKEW_MS

      // Parse persistedCapturedAt from the server response.
      const persisted = normalizeCapturedAt(persistedCapturedAt)
      const persistedMs = persisted ? Date.parse(persisted) : null

      // Ignore genuinely stale responses: if the server's persisted capture is strictly older
      // than our last known persisted capture, don't move the floor or offset backwards.
      // (Equal is allowed: a rejected capture returns the same persisted capture we already know.)
      if (persistedMs !== null && lastPersistedCapturedAt !== null && persistedMs < lastPersistedCapturedAt) {
        // Stale response; keep our newer floor.
        return
      }

      // Only skip offset update if serverNow hasn't advanced AND no recovery is needed.
      if (lastServerNow !== null && serverNow <= lastServerNow && !captureTooFarAhead) return

      offset = serverNow - now
      if (captureTooFarAhead) {
        // Recover from the rejected future capture without dropping below the last
        // accepted one; the server ignores later saves that are not strictly newer.
        lastCapturedAt = Math.max(serverNow, lastAcceptedAt ?? serverNow)
      } else if (lastCapturedAt !== null) {
        // A capture inside the allowed skew reached the server and is a safe floor.
        lastAcceptedAt = Math.max(lastAcceptedAt ?? lastCapturedAt, lastCapturedAt)
      }
      if (persistedMs !== null) {
        // Raise the persisted floor monotonically.
        lastPersistedCapturedAt = Math.max(lastPersistedCapturedAt ?? persistedMs, persistedMs)
        // The persisted capture is also a safe accepted floor.
        lastAcceptedAt = Math.max(lastAcceptedAt ?? persistedMs, persistedMs)
      }
      if (lastServerNow === null && lastCapturedAt !== null && lastCapturedAt > now + offset + CAPTURE_CLOCK_SKEW_MS) {
        // The initial capture used an uncorrected clock and was too far ahead to persist.
        lastCapturedAt = now + offset
      }
      lastServerNow = serverNow
    },
  }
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
