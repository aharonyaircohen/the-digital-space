'use client'

import { useEffect, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import {
  mayOpenSaveGateFromAdvancement, maySavePersistedPosition, maySettleFromPlayingTimeout,
  normalizeDurationSeconds, persistedPositionSeconds, primeAdvancement, recordAdvancementReading,
  resumePositionReached, resumeSeconds,
} from '../../../progress/domain'
import { createLatestOnlyGate, playbackSaveDue, type createPlaybackCaptureClock, waitForKnownDuration } from '../../../progress/playback'

type YouTubePlayerInstance = {
  destroy: () => void
  getCurrentTime: () => number
  getDuration: () => number
  getIframe: () => HTMLIFrameElement
  seekTo: (seconds: number, allowSeekAhead: boolean) => void
}

type YouTubeEvent = { data: number }

type YouTubeErrorEvent = { data: number }

type YouTubeNamespace = {
  Player: new (element: HTMLElement, options: {
    videoId: string
    host?: string
    width?: string | number
    height?: string | number
    playerVars?: Record<string, string | number>
    events?: {
      onReady?: () => void
      onStateChange?: (event: YouTubeEvent) => void
      onError?: (event: YouTubeErrorEvent) => void
    }
  }) => YouTubePlayerInstance
  PlayerState: { ENDED: number; PLAYING: number; PAUSED: number; CUED: number; BUFFERING: number }
}

declare global {
  interface Window {
    YT?: YouTubeNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

const API_LOAD_TIMEOUT_MS = 9_000
const PLAYER_READY_TIMEOUT_MS = 10_000
const RESUME_SETTLE_MS = 1_500
let apiPromise: Promise<YouTubeNamespace> | null = null

function loadYouTubeApi(): Promise<YouTubeNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (apiPromise) return apiPromise
  apiPromise = new Promise((resolve, reject) => {
    let settled = false
    let script: HTMLScriptElement | undefined
    const previous = window.onYouTubeIframeAPIReady

    function settle(error?: Error) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (window.onYouTubeIframeAPIReady === onReady) window.onYouTubeIframeAPIReady = previous
      if (!error) {
        resolve(window.YT as YouTubeNamespace)
        return
      }
      // Drop the failed script and promise so a later mount can try again.
      script?.remove()
      apiPromise = null
      reject(error)
    }
    function onReady() {
      previous?.()
      if (window.YT?.Player) settle()
      else settle(new Error('YouTube IFrame API unavailable'))
    }

    window.onYouTubeIframeAPIReady = onReady
    const timer = setTimeout(() => settle(new Error('YouTube IFrame API timed out')), API_LOAD_TIMEOUT_MS)
    script = document.querySelector<HTMLScriptElement>('script[src="https://www.youtube.com/iframe_api"]') ?? undefined
    if (!script) {
      script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      document.head.appendChild(script)
    }
    script.addEventListener('error', () => settle(new Error('YouTube IFrame API failed to load')), {once: true})
  })
  return apiPromise
}

export function YouTubePlayer({ courseId, lessonId, videoId, title, startSeconds, captureClock, onEnded, onPosition, onPlaying }: {
  courseId: number
  lessonId: number
  videoId: string
  title: string
  startSeconds: number
  captureClock: ReturnType<typeof createPlaybackCaptureClock>
  onEnded: () => void
  /** `capturedAt` is the same capture clock value posted with the save. */
  onPosition: (lessonId: number, seconds: number, capturedAt: number) => void
  onPlaying?: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const onEndedRef = useRef(onEnded)
  const onPositionRef = useRef(onPosition)
  const onPlayingRef = useRef(onPlaying)
  const startRef = useRef(startSeconds)
  const [fallback, setFallback] = useState(false)

  useEffect(() => { onEndedRef.current = onEnded }, [onEnded])
  useEffect(() => { onPositionRef.current = onPosition }, [onPosition])
  useEffect(() => { onPlayingRef.current = onPlaying }, [onPlaying])
  useEffect(() => { startRef.current = startSeconds }, [startSeconds])

  useEffect(() => {
    const wrapper = host.current
    if (!wrapper) return
    let disposed = false
    let failed = false
    let instance: YouTubePlayerInstance | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let playerReadyTimeout: ReturnType<typeof setTimeout> | undefined
    let settleTimer: ReturnType<typeof setTimeout> | undefined
    let durationWaitTimer: ReturnType<typeof setTimeout> | undefined
    let durationWaitResolve: (() => void) | undefined
    let currentWaitId = 0
    const resumeWaitGate = createLatestOnlyGate()
    let lastSavedAt: number | null = null
    let playerReady = false
    let positionSettled = false
    let seekPending = false
    let playingOrPaused = false
    let playbackAdvancing = false
    let durationReported = false
    // Primed and updated through the shared helper: only whole-second readings
    // count as advancement evidence for a nonzero resume point.
    let advancementTracker = primeAdvancement(null)
    const PLAYING_ADVANCE_TIMEOUT_MS = 5_000
    let playingAdvanceTimer: ReturnType<typeof setTimeout> | undefined
    // A landed resume/seek or genuinely advancing playback makes later zeros
    // eligible to save. Until then a PLAYING timeout or a flush must not turn
    // a startup 0 into a write over a nonzero resume point.
    let playbackHasAdvanced = false

    function tryGetCurrentTime(): number | null {
      if (!instance) return null
      try {
        const value = instance.getCurrentTime()
        if (typeof value !== 'number' || !Number.isFinite(value)) return null
        return value
      } catch {
        return null
      }
    }

    // A throwing getDuration must never abort a flush before onPosition/fetch
    // or prevent the auto-next after ENDED.
    function tryGetDuration(): number | null {
      if (!instance) return null
      try {
        const value = instance.getDuration()
        if (typeof value !== 'number' || !Number.isFinite(value)) return null
        return value
      } catch {
        return null
      }
    }

    // The duration wait is bounded and cancellable: nothing may run after the
    // player was destroyed.
    const supersedeDurationWait = () => {
      if (durationWaitTimer) { clearTimeout(durationWaitTimer); durationWaitTimer = undefined }
      if (durationWaitResolve) {
        const resolve = durationWaitResolve
        durationWaitResolve = undefined
        resolve()
      }
      // Does not invalidate the gate; the new wait gets a fresh token.
    }
    const clearDurationWaitTimer = () => {
      supersedeDurationWait()
      resumeWaitGate.invalidate()
    }
    const sleepForDuration = (ms: number) => new Promise<void>(resolve => {
      if (disposed || failed) { resolve(); return }
      durationWaitResolve = resolve
      durationWaitTimer = setTimeout(() => {
        durationWaitTimer = undefined
        durationWaitResolve = undefined
        resolve()
      }, ms)
    })

    // Cache the duration for later list views. The server writes it once when
    // empty (or corrects a change); no API key and no YouTube HTML is fetched.
    const reportDuration = () => {
      if (disposed || failed || !instance || durationReported) return
      const raw = tryGetDuration()
      const duration = normalizeDurationSeconds(raw)
      if (duration === null) return
      durationReported = true
      void fetch('/api/lesson-duration', {
        method: 'POST', credentials: 'same-origin',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({courseId, lessonId, durationSeconds: duration}),
      }).catch(() => {})
    }

    const clearSettleTimer = () => {
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = undefined }
    }
    const clearPlayingAdvanceTimer = () => {
      if (playingAdvanceTimer) { clearTimeout(playingAdvanceTimer); playingAdvanceTimer = undefined }
    }
    const stopTimer = () => {
      if (timer) { clearInterval(timer); timer = undefined }
      clearPlayingAdvanceTimer()
    }
    const resumeReached = () => {
      if (!instance) return false
      const current = tryGetCurrentTime()
      if (current === null) return false
      const start = resumeSeconds(startRef.current, tryGetDuration())
      // Floor through the shared helper: a subsecond startup reading that
      // persists as 0 cannot settle a nonzero target, start=1 included.
      return resumePositionReached(persistedPositionSeconds(current), start)
    }
    const settleResume = () => {
      if (disposed || failed || !seekPending) return
      clearSettleTimer()
      clearPlayingAdvanceTimer()
      // The initial seek has landed; a later deliberate seek to zero is real.
      playbackHasAdvanced = true
      seekPending = false
      positionSettled = true
    }
    const armResumeSettle = () => {
      if (disposed || failed || !seekPending || settleTimer) return
      settleTimer = setTimeout(() => {
        settleTimer = undefined
        if (disposed || failed || !seekPending) return
        const current = tryGetCurrentTime()
        // Only a landed seek may open the zero-save gate. A PLAYING/PAUSED
        // report while getCurrentTime is unavailable is not evidence of that.
        if (resumeReached()) {
          settleResume()
          return
        }
        if (current === null) {
          // Keep the gate closed, but prime bounded recovery so that once time
          // is readable the interval can settle on a landed seek or after the
          // required whole-second ticks. No tight retry loop.
          if (!playbackAdvancing) {
            playbackAdvancing = true
            advancementTracker = primeAdvancement(null)
          }
          return
        }
        if (playingOrPaused && current !== null) {
          // Start a bounded recovery: if playback keeps advancing in whole
          // seconds, open the gate. A subsecond prime persists as null.
          if (!playbackAdvancing) {
            playbackAdvancing = true
            advancementTracker = primeAdvancement(current)
          }
          if (!playingAdvanceTimer) {
            playingAdvanceTimer = setTimeout(() => {
              playingAdvanceTimer = undefined
              if (disposed || failed || !seekPending) return
              // Re-read the player: the time sampled when the timer was armed may
              // be long stale by the time it fires.
              const currentAtTimeout = tryGetCurrentTime()
              if (currentAtTimeout === null) return
              // Only settle if a valid path already opened the gate, or if the
              // resume point is genuinely zero and the reading persists as 0.
              // A startup 0 (including a subsecond reading) after 5s of PLAYING
              // must not open the gate for a nonzero resume point. The decision
              // lives in the shared domain helper, not in this timer.
              const persistedAtTimeout = persistedPositionSeconds(currentAtTimeout)
              const resumePointAtTimeout = resumeSeconds(startRef.current, tryGetDuration())
              if (maySettleFromPlayingTimeout(persistedAtTimeout, resumePointAtTimeout, playbackHasAdvanced)) {
                settleResume()
              }
            }, PLAYING_ADVANCE_TIMEOUT_MS)
          }
        }
      }, RESUME_SETTLE_MS)
    }
    const trackAdvancement = (current: number) => {
      if (!playbackAdvancing || seekPending === false) return
      const next = recordAdvancementReading(advancementTracker, current)
      advancementTracker = next.tracker
      // The gate write is gated by the shared decision: whole-second ticks and
      // a reading that persists as >= 1. A zero resume target is allowed too
      // (nothing stored to overwrite); increasing raw subsecond readings
      // cannot reach this branch.
      if (mayOpenSaveGateFromAdvancement(next)) {
        playbackHasAdvanced = true
        clearPlayingAdvanceTimer()
        settleResume()
      }
    }

    const save = (force: boolean) => {
      if (disposed || failed || !instance || !playerReady || !positionSettled) return
      const currentTime = tryGetCurrentTime()
      if (currentTime === null) return
      const seconds = persistedPositionSeconds(currentTime)
      if (seconds === null) return
      // Reject startup zeros: if the reading persists as 0 but playback hasn't
      // validly advanced and this isn't an explicit seek to zero (resume point
      // is 0), don't save. This prevents a pause/page-hide/periodic flush from
      // overwriting a legitimate resume point with 0.
      const resumePoint = resumeSeconds(startRef.current, tryGetDuration())
      if (!maySavePersistedPosition(seconds, resumePoint, playbackHasAdvanced)) {
        return
      }
      const now = Date.now()
      if (!force && !playbackSaveDue(lastSavedAt, now)) return
      lastSavedAt = now
      const capturedAt = captureClock.capture(now)
      // Keep the remount source current immediately; the network can lag.
      onPositionRef.current(lessonId, seconds, capturedAt)
      // Network and abort failures are intentionally ignored; playback continues.
      void fetch('/api/progress-position', {
        method: 'POST', credentials: 'same-origin', keepalive: force,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({courseId, lessonId, positionSeconds: seconds, capturedAt}),
      }).then(async response => {
        if (!response.ok) return
        const result = await response.json() as {serverNow?: unknown; persistedCapturedAt?: unknown}
        captureClock.sync(result.serverNow, Date.now(), result.persistedCapturedAt, capturedAt)
      }).catch(() => {})
    }
    const flush = () => save(true)
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }

    // The IFrame API replaces its target node, so React owns only the wrapper.
    const target = document.createElement('div')
    target.style.width = '100%'
    target.style.height = '100%'
    wrapper.appendChild(target)

    const showFallback = () => {
      if (disposed || failed) return
      failed = true
      if (playerReadyTimeout) { clearTimeout(playerReadyTimeout); playerReadyTimeout = undefined }
      clearSettleTimer()
      clearDurationWaitTimer()
      stopTimer()
      playerReady = false
      positionSettled = false
      seekPending = false
      playingOrPaused = false
      playbackAdvancing = false
      playbackHasAdvanced = false
      advancementTracker = primeAdvancement(null)
      instance?.destroy()
      instance = undefined
      target.remove()
      setFallback(true)
    }

    loadYouTubeApi().then(YT => {
      if (disposed) { target.remove(); return }
      try {
        instance = new YT.Player(target, {
          videoId,
          host: 'https://www.youtube-nocookie.com',
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1, playsinline: 1, enablejsapi: 1, origin: window.location.origin,
            rel: 0, hl: 'he', start: resumeSeconds(startRef.current),
          },
          events: {
            onReady: () => {
              if (disposed || failed) return
              if (playerReadyTimeout) { clearTimeout(playerReadyTimeout); playerReadyTimeout = undefined }
              playerReady = true
              reportDuration()
              const iframe = instance?.getIframe()
              if (iframe) {
                iframe.title = `נגן וידאו: ${title}`
                iframe.referrerPolicy = 'strict-origin-when-cross-origin'
                iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
                iframe.allowFullscreen = true
              }
              const applyResume = (duration: number | null) => {
                if (disposed || failed) return
                const start = resumeSeconds(startRef.current, duration)
                const current = tryGetCurrentTime()
                // Use the same whole-second value the flush persists: a subsecond
                // reading that floors to 0 is a startup zero for a nonzero target,
                // not "already there" (start=1 included).
                const persisted = current === null ? null : persistedPositionSeconds(current)
                const needsSeek = !resumePositionReached(persisted, start)
                if (needsSeek) instance?.seekTo(start, true)
                if (needsSeek) {
                  seekPending = true
                  positionSettled = false
                  // Preserve playingOrPaused if PLAYING/PAUSED was already observed
                  // during the duration wait. Only initialise to false when no
                  // state was seen, matching main's synchronous onReady path.
                  armResumeSettle()
                } else {
                  seekPending = false
                  // Already at the resume point: no seek was needed, so a later
                  // deliberate seek to zero is not a startup zero either.
                  playbackHasAdvanced = true
                  positionSettled = true
                }
              }
              const firstDuration = tryGetDuration()
              // The duration is often unknown on the first ready event: seeking
              // straight into the final seconds would end the video right away,
              // so wait briefly for a known duration before deciding the target.
              // A second onReady gets a fresh token; only the latest operation's
              // result may call applyResume. If positionSettled is already true,
              // a second onReady must not start a new wait; applyResume directly
              // as main's synchronous path would.
              const token = resumeWaitGate.next()
              if (resumeSeconds(startRef.current) > 0 && normalizeDurationSeconds(firstDuration) === null) {
                if (positionSettled) {
                  applyResume(firstDuration)
                  return
                }
                // Supersede any previous duration wait: clear its timer and resolve
                // its promise so the old waitForKnownDuration chain ends. The token
                // gate ensures its result is ignored. A fresh waitId lets the
                // shouldContinue callback stop the superseded chain before it
                // schedules another sleep.
                supersedeDurationWait()
                const waitId = ++currentWaitId
                void waitForKnownDuration(
                  () => tryGetDuration(),
                  sleepForDuration,
                  {shouldContinue: () => !disposed && !failed && currentWaitId === waitId && resumeWaitGate.isCurrent(token)}
                )
                  .then(duration => { if (resumeWaitGate.isCurrent(token) && !disposed && !failed) applyResume(duration) })
                  .catch(() => { if (resumeWaitGate.isCurrent(token) && !disposed && !failed) applyResume(null) })
                return
              }
              applyResume(firstDuration)
            },
            onError: () => {
              if (disposed || failed) return
              if (playerReadyTimeout) { clearTimeout(playerReadyTimeout); playerReadyTimeout = undefined }
              showFallback()
            },
            onStateChange: event => {
              if (disposed || failed) return
              // onReady may report 0; retry until the state change exposes it.
              reportDuration()
              if (seekPending && resumeReached()) settleResume()
              if (event.data === YT.PlayerState.PLAYING) {
                playingOrPaused = true
                if (seekPending) armResumeSettle()
                if (!timer) timer = setInterval(() => {
                  if (seekPending) {
                    if (resumeReached()) settleResume()
                    else {
                      const current = tryGetCurrentTime()
                      if (current !== null) trackAdvancement(current)
                    }
                  }
                  save(false)
                }, 1000)
                onPlayingRef.current?.()
                return
              }
              stopTimer()
              if (event.data === YT.PlayerState.PAUSED) {
                playingOrPaused = true
                if (seekPending) armResumeSettle()
              }
              if (event.data === YT.PlayerState.PAUSED || event.data === YT.PlayerState.ENDED) save(true)
              if (event.data === YT.PlayerState.ENDED) onEndedRef.current()
            },
          },
        })
        // onReady may run during construction, so never arm a timeout that outlives it.
        if (!playerReady && !failed) {
          playerReadyTimeout = setTimeout(() => {
            if (disposed || failed || playerReady) return
            showFallback()
          }, PLAYER_READY_TIMEOUT_MS)
        }
      } catch {
        showFallback()
      }
    }).catch(showFallback)

    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (!failed && playerReady && positionSettled) save(true)
      disposed = true
      stopTimer()
      clearSettleTimer()
      clearDurationWaitTimer()
      if (playerReadyTimeout) { clearTimeout(playerReadyTimeout); playerReadyTimeout = undefined }
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      instance?.destroy()
      instance = undefined
      target.remove()
    }
  }, [captureClock, courseId, lessonId, videoId, title])

  const fallbackStart = resumeSeconds(startSeconds)
  const fallbackSrc = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1${fallbackStart > 0 ? `&start=${fallbackStart}` : ''}`

  return <Box ref={host} sx={{
    position: 'absolute', inset: 0, bgcolor: 'var(--learner-video-placeholder)', borderRadius: 'var(--r-lg)', overflow: 'hidden',
    '& iframe': { position: 'absolute', inset: 0, display: 'block', width: '100%', height: '100%', border: 0 },
  }}>
    {fallback && <Box component="iframe" src={fallbackSrc} title={`נגן וידאו: ${title}`}
      referrerPolicy="strict-origin-when-cross-origin"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />}
  </Box>
}
