'use client'

import { useEffect, useRef } from 'react'
import Box from '@mui/material/Box'
import { normalizePositionSeconds, resumeSeconds } from '../../../progress/domain'
import { playbackSaveDue } from '../../../progress/playback'

type YouTubePlayerInstance = {
  destroy: () => void
  getCurrentTime: () => number
  getDuration: () => number
  getIframe: () => HTMLIFrameElement
  seekTo: (seconds: number, allowSeekAhead: boolean) => void
}

type YouTubeEvent = { data: number }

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

let apiPromise: Promise<YouTubeNamespace> | null = null

function loadYouTubeApi(): Promise<YouTubeNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (apiPromise) return apiPromise
  apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previous?.()
      if (window.YT?.Player) resolve(window.YT)
      else reject(new Error('YouTube IFrame API unavailable'))
    }
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      script.onerror = () => reject(new Error('YouTube IFrame API failed to load'))
      document.head.appendChild(script)
    }
  })
  return apiPromise
}

export function YouTubePlayer({ courseId, lessonId, videoId, title, startSeconds, onEnded }: {
  courseId: number
  lessonId: number
  videoId: string
  title: string
  startSeconds: number
  onEnded: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const onEndedRef = useRef(onEnded)
  const startRef = useRef(startSeconds)

  useEffect(() => { onEndedRef.current = onEnded }, [onEnded])
  useEffect(() => { startRef.current = startSeconds }, [startSeconds])

  useEffect(() => {
    const wrapper = host.current
    if (!wrapper) return
    let disposed = false
    let instance: YouTubePlayerInstance | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let lastSavedAt: number | null = null

    const save = (force: boolean) => {
      if (!instance) return
      const seconds = normalizePositionSeconds(Math.floor(instance.getCurrentTime() ?? 0))
      if (seconds === null) return
      const now = Date.now()
      if (!force && !playbackSaveDue(lastSavedAt, now)) return
      lastSavedAt = now
      // Network and abort failures are intentionally ignored; playback continues.
      void fetch('/api/progress-position', {
        method: 'POST', credentials: 'same-origin', keepalive: force,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({courseId, lessonId, positionSeconds: seconds}),
      }).catch(() => {})
    }
    const stopTimer = () => {
      if (timer) { clearInterval(timer); timer = undefined }
    }
    const flush = () => save(true)
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }

    // The IFrame API replaces its target node, so React owns only the wrapper.
    const target = document.createElement('div')
    target.style.width = '100%'
    target.style.height = '100%'
    wrapper.appendChild(target)

    loadYouTubeApi().then(YT => {
      if (disposed) { target.remove(); return }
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
            const iframe = instance?.getIframe()
            if (iframe) {
              iframe.title = `נגן וידאו: ${title}`
              iframe.referrerPolicy = 'strict-origin-when-cross-origin'
              iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
              iframe.allowFullscreen = true
            }
            const start = resumeSeconds(startRef.current, instance?.getDuration())
            const current = instance?.getCurrentTime() ?? 0
            if (start > 0 && current < start - 1) instance?.seekTo(start, true)
            else if (start === 0 && current > 1) instance?.seekTo(0, true)
          },
          onStateChange: event => {
            if (event.data === YT.PlayerState.PLAYING) {
              if (!timer) timer = setInterval(() => save(false), 1000)
              return
            }
            stopTimer()
            if (event.data === YT.PlayerState.PAUSED || event.data === YT.PlayerState.ENDED) save(true)
            if (event.data === YT.PlayerState.ENDED) onEndedRef.current()
          },
        },
      })
    }).catch(() => {})

    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      disposed = true
      stopTimer()
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      save(true)
      instance?.destroy()
      instance = undefined
      target.remove()
    }
  }, [courseId, lessonId, videoId, title])

  return <Box ref={host} sx={{
    position: 'absolute', inset: 0, bgcolor: '#153b36', borderRadius: 2, overflow: 'hidden',
    '& iframe': { position: 'absolute', inset: 0, display: 'block', width: '100%', height: '100%', border: 0 },
  }} />
}
