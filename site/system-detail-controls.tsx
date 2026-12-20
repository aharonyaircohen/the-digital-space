'use client'

import {useEffect, useRef, useState} from 'react'
import {safeComponentImage} from '../content/manual-system'

export function ComponentChecklist({storageKey, labelledBy}: {storageKey: string; labelledBy: string}) {
  const [checked, setChecked] = useState(false)
  const ready = useRef(false)
  useEffect(() => {
    // Defer reading until after hydration. The server and initial browser markup
    // both render unchecked; no default state is written over an existing choice.
    let active = true
    queueMicrotask(() => {
      if (!active) return
      let saved = false
      try { saved = localStorage.getItem(storageKey) === '1' } catch { /* In-memory interaction remains available. */ }
      setChecked(saved)
      ready.current = true
    })
    return () => {active = false; ready.current = false}
  }, [storageKey])
  return <label className="system-check">
    <input type="checkbox" aria-labelledby={labelledBy} checked={checked} onChange={event => {
      setChecked(event.target.checked)
      if (ready.current) try {localStorage.setItem(storageKey, event.target.checked ? '1' : '0')} catch { /* Quota/privacy failure is non-fatal. */ }
    }} />
  </label>
}

export function TechnicalIcon() {
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
    <path d="M14 9h20v7l5 8v14a3 3 0 0 1-3 3H12a3 3 0 0 1-3-3V24l5-8V9Z" />
    <path d="M18 5h12M14 16h20M10 28h28M17 34h14M24 20v4" />
  </svg>
}

export function ComponentMedia({image}: {image?: string}) {
  const src = safeComponentImage(image)
  const [failed, setFailed] = useState<string>()
  const imageRef = useRef<HTMLImageElement>(null)
  useEffect(() => {
    // A cached failure can finish before React attaches the error handler.
    let active = true
    queueMicrotask(() => {
      const image = imageRef.current
      if (active && src && image?.complete && !image.naturalWidth) setFailed(src)
    })
    return () => {active = false}
  }, [src])
  return <span className="system-media" aria-hidden="true">
    {src && failed !== src
      // Verified future product images are decorative beside the original name.
      // eslint-disable-next-line @next/next/no-img-element
      ? <img ref={imageRef} src={src} alt="" onError={() => setFailed(src)} />
      : <TechnicalIcon />}
  </span>
}
