'use client'
/* eslint-disable @next/next/no-img-element */
import {useState} from 'react'
import {EmphasisText} from './emphasis'
import {plainEmphasisText} from '../shared/emphasis.ts'

// Keep loading/failure state with the image, never with the server-rendered copy.
export function HeroImage({src, alt, credit}: {src: string; alt?: string | null; credit?: string | null}) {
  const [loadedSource, setLoadedSource] = useState<string | null>(null)
  const loaded = loadedSource === src
  function recordImage(image: HTMLImageElement) {
    setLoadedSource(image.complete && image.naturalWidth > 0 ? src : null)
  }
  return <div className="site-hero-media" data-loaded={loaded ? 'true' : 'false'}>
    <img className="site-hero-image" src={src} alt={plainEmphasisText(alt || '')} fetchPriority="high" width="1800" height="1100"
      ref={image => {if (image) recordImage(image)}} onLoad={event => recordImage(event.currentTarget)} onError={() => setLoadedSource(null)}/>
    {loaded && credit && <small className="site-image-credit"><EmphasisText text={credit}/></small>}
  </div>
}
