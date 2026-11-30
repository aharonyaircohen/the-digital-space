'use client'

import { useEffect, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import { persistedPositionSeconds, resumePositionReached, resumeSeconds } from '../../../progress/domain'
import { playbackSaveDue, type createPlaybackCaptureClock } from '../../../progress/playback'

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
  onPosition: (lessonId: number, seconds: number) => void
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
    let lastSavedAt: number | null = null
    let playerReady = false
    let positionSettled = false
    let seekPending = false
    let playingOrPaused = false
    let playbackAdvancing = false
    let lastSeenTime: number | null = null
    let advancingTicks = 0
    const ADVANCING_TICKS_REQUIRED = 2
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
      const start = resumeSeconds(startRef.current, instance.getDuration())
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
          // is readable the interval can settle on a landed seek or after
          // ADVANCING_TICKS_REQUIRED increasing readings. No tight retry loop.
          if (!playbackAdvancing) {
            playbackAdvancing = true
            lastSeenTime = null
            advancingTicks = 0
          }
          return
        }
        if (playingOrPaused && current !== null) {
          // Start a bounded recovery: if playback keeps advancing, open the gate.
          if (!playbackAdvancing) {
            playbackAdvancing = true
            lastSeenTime = current
            advancingTicks = 0
          }
          if (!playingAdvanceTimer) {
            playingAdvanceTimer = setTimeout(() => {
              playingAdvanceTimer = undefined
              if (disposed || failed || !seekPending) return
              // Re-read the player: the time sampled when the timer was armed may
              // be long stale by the time it fires.
              const currentAtTimeout = tryGetCurrentTime()
              if (currentAtTimeout === null) return
              // Only settle if playback has genuinely advanced (currentTime increased)
              // or if we're at a genuine zero seek (resume point is 0 and we reached it).
              // A startup 0 after 5s of PLAYING must not open the gate.
              const atGenuineZero = currentAtTimeout !== null
                && persistedPositionSeconds(currentAtTimeout) === 0
                && resumeSeconds(startRef.current, instance?.getDuration() ?? 0) === 0
              if (playbackHasAdvanced || atGenuineZero) {
                settleResume()
              }
            }, PLAYING_ADVANCE_TIMEOUT_MS)
          }
        }
      }, RESUME_SETTLE_MS)
    }
    const trackAdvancement = (current: number) => {
      if (!playbackAdvancing || seekPending === false) return
      if (lastSeenTime !== null && current > lastSeenTime) {
        advancingTicks++
        if (advancingTicks >= ADVANCING_TICKS_REQUIRED) {
          playbackHasAdvanced = true
          clearPlayingAdvanceTimer()
          settleResume()
          return
        }
      }
      lastSeenTime = current
    }

    const save = (force: boolean) => {
      if (disposed || failed || !instance || !playerReady || !positionSettled) return
      const currentTime = tryGetCurrentTime()
      if (currentTime === null) return
      const seconds = persistedPositionSeconds(currentTime)
      if (seconds === null) return
      // Reject startup zeros: if the reading floors to 0 but playback hasn't
      // genuinely advanced and this isn't an explicit seek to zero (resume
      // point is 0), don't save. This prevents a pause/page-hide/periodic
      // flush from overwriting a legitimate resume point with 0.
      const resumePoint = resumeSeconds(startRef.current, instance.getDuration())
      const isGenuineZeroSeek = seconds === 0 && resumePoint === 0
      if (seconds === 0 && !playbackHasAdvanced && !isGenuineZeroSeek) {
        return
      }
      const now = Date.now()
      if (!force && !playbackSaveDue(lastSavedAt, now)) return
      lastSavedAt = now
      const capturedAt = captureClock.capture(now)
      // Keep the remount source current immediately; the network can lag.
      onPositionRef.current(lessonId, seconds)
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
      stopTimer()
      playerReady = false
      positionSettled = false
      seekPending = false
      playingOrPaused = false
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
              const iframe = instance?.getIframe()
              if (iframe) {
                iframe.title = `נגן וידאו: ${title}`
                iframe.referrerPolicy = 'strict-origin-when-cross-origin'
                iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
                iframe.allowFullscreen = true
              }
              const start = resumeSeconds(startRef.current, instance?.getDuration())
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
                playingOrPaused = false
                armResumeSettle()
              } else {
                seekPending = false
                // Already at the resume point: no seek was needed, so a later
                // deliberate seek to zero is not a startup zero either.
                playbackHasAdvanced = true
                positionSettled = true
              }
            },
            onError: () => {
              if (disposed || failed) return
              if (playerReadyTimeout) { clearTimeout(playerReadyTimeout); playerReadyTimeout = undefined }
              showFallback()
            },
            onStateChange: event => {
              if (disposed || failed) return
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
    position: 'absolute', inset: 0, bgcolor: '#153b36', borderRadius: 2, overflow: 'hidden',
    '& iframe': { position: 'absolute', inset: 0, display: 'block', width: '100%', height: '100%', border: 0 },
  }}>
    {fallback && <Box component="iframe" src={fallbackSrc} title={`נגן וידאו: ${title}`}
      referrerPolicy="strict-origin-when-cross-origin"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />}
  </Box>
}
