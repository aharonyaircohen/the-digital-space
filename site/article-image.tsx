'use client'
/* eslint-disable @next/next/no-img-element */
import {useState} from 'react'

type Props = {src: string; alt?: string; variant: 'compact' | 'hero'}
export function ArticleImage(props: Props) {
  // A new URL gets a fresh loading state, including editor replacements.
  return <ImageState key={props.src} {...props}/>
}
function ImageState({src, alt = '', variant}: Props) {
  const [failed, setFailed] = useState(false)
  return <span className={`article-image article-image-${variant}`} data-image-state={failed ? 'error' : 'ready'}>
    {failed ? <svg aria-hidden="true" viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M6 17c10-15 17 15 27 0s15 0 9 2M6 30c10-15 17 15 27 0s15 0 9 2"/>
    </svg> : <img src={src} alt={alt} loading={variant === 'compact' ? 'lazy' : undefined}
      onError={() => setFailed(true)} onLoad={() => setFailed(false)}/>}
  </span>
}
