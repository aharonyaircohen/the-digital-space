import { normalizeDurationSeconds } from './domain.ts'

export const PLAYBACK_SAVE_INTERVAL_MS = 10_000

/** Gate that only lets the latest operation's result through. */
export function createLatestOnlyGate() {
  let token = 0
  return {
    /** Returns a fresh token for a new operation. */
    next() {
      return ++token
    },
    /** True if the token belongs to the latest operation. */
    isCurrent(candidate: number) {
      return candidate === token
    },
    /** Invalidate all pending operations. */
    invalidate() {
      token++
    },
    /** The current token value (for debugging). */
    get token() {
      return token
    },
  }
}

/** Position saves are throttled per lesson while playing; flushes bypass this. */
export function playbackSaveDue(lastSavedAt: number | null, now: number, interval = PLAYBACK_SAVE_INTERVAL_MS) {
  return lastSavedAt === null || now - lastSavedAt >= interval
}

/**
 * Wait for a known video duration: the IFrame API often reports 0 until the
 * playback actually started. The duration is checked immediately and then once
 * after each sleep; a throwing read is an unknown duration, not a failure.
 * An optional shouldContinue callback is checked before each attempt; if it
 * returns false the wait aborts and returns null.
 */
export async function waitForKnownDuration(
  read: () => unknown,
  sleep: (ms: number) => Promise<void>,
  {attempts = 6, intervalMs = 250, shouldContinue}: {attempts?: number; intervalMs?: number; shouldContinue?: () => boolean} = {},
): Promise<number | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (shouldContinue && !shouldContinue()) return null
    let value: unknown = null
    try {
      value = read()
    } catch {
      value = null
    }
    const duration = normalizeDurationSeconds(value)
    if (duration !== null) return duration
    if (attempt < attempts - 1) await sleep(intervalMs)
  }
  return null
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
    /**
     * Sync the clock with a server response.
     * @param serverNow - Server's current timestamp (ms since epoch)
     * @param now - Local timestamp when the response was received (ms since epoch)
     * @param persistedCapturedAt - The server's persisted capture timestamp (ISO string or ms)
     * @param requestCapturedAt - The capture timestamp that was sent with this request (ms since epoch).
     *   Used to determine if *this specific capture* was rejected as too far ahead.
     */
    sync(serverNow: unknown, now: number, persistedCapturedAt: unknown, requestCapturedAt: number) {
      if (typeof serverNow !== 'number' || !Number.isSafeInteger(serverNow)) return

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

      // Determine if *this specific request's capture* was too far ahead of the server.
      // Use requestCapturedAt (the capture timestamp sent with the request), not lastCapturedAt,
      // so a late response for an earlier request cannot rebase a newer in-flight capture.
      const captureTooFarAhead = requestCapturedAt > serverNow + CAPTURE_CLOCK_SKEW_MS

      // Incorporate persistedCapturedAt FIRST, before any rebase.
      // This ensures a response whose persistedCapturedAt is newer than the pre-persist
      // floor cannot leave the next capture below that persisted timestamp.
      if (persistedMs !== null) {
        // Raise the persisted floor monotonically.
        lastPersistedCapturedAt = Math.max(lastPersistedCapturedAt ?? persistedMs, persistedMs)
        // The persisted capture is also a safe accepted floor.
        lastAcceptedAt = Math.max(lastAcceptedAt ?? persistedMs, persistedMs)
        // The next capture must be strictly above what the server already stored,
        // so raise the capture floor too. Never lower it.
        if (lastCapturedAt !== null) lastCapturedAt = Math.max(lastCapturedAt, persistedMs)
      }

      // Only skip offset update if serverNow hasn't advanced AND no recovery is needed.
      if (lastServerNow !== null && serverNow <= lastServerNow && !captureTooFarAhead) return

      offset = serverNow - now

      if (captureTooFarAhead) {
        // Recover from the rejected future capture without dropping below the last
        // accepted one; the server ignores later saves that are not strictly newer.
        // A rejected too-far-ahead capture must not pin the floor to the rejected timestamp.
        // A late response for an older request must not rebase a newer in-flight capture.
        if (lastCapturedAt === null || lastCapturedAt <= requestCapturedAt) {
          lastCapturedAt = Math.max(serverNow, lastAcceptedAt ?? serverNow)
        }
      } else if (requestCapturedAt !== null) {
        // A capture inside the allowed skew reached the server and is a safe floor.
        lastAcceptedAt = Math.max(lastAcceptedAt ?? requestCapturedAt, requestCapturedAt)
      }

      if (
        lastServerNow === null && lastCapturedAt !== null &&
        // The response must belong to the latest capture: a newer in-flight
        // capture stays the floor even when this is the first response.
        lastCapturedAt <= requestCapturedAt &&
        lastCapturedAt > now + offset + CAPTURE_CLOCK_SKEW_MS
      ) {
        // The initial capture used an uncorrected clock and was too far ahead to persist.
        // Rebase without dropping below a floor the server already accepted.
        lastCapturedAt = Math.max(now + offset, lastAcceptedAt ?? now + offset)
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
