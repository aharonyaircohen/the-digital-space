'use client'

import {useEffect, useRef, useState} from 'react'
import {TechnicalIcon, type ComponentIcon} from './system-component-icons'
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

export function ComponentMedia({image, icon = 'generic'}: {image?: string; icon?: ComponentIcon}) {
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
      : <TechnicalIcon icon={icon} />}
  </span>
}
