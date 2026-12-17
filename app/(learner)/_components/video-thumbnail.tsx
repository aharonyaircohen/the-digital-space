'use client'

import { useCallback, useState } from 'react'
import Box from '@mui/material/Box'
import { youtubeThumbnailUrl } from './video-lesson-url'

type ThumbnailProps = { videoId?: string | null; width: number; responsive?: boolean }

/** Decorative artwork shared by recording rows and both continue variants. */
export function VideoThumbnail({ videoId, ...props }: ThumbnailProps) {
  const src = videoId ? youtubeThumbnailUrl(videoId) : null
  // A new source remounts the error state, including A → B → A navigation.
  return src ? <ThumbnailImage key={src} src={src} {...props} /> : null
}

function ThumbnailImage({ src, width, responsive = false }: Omit<ThumbnailProps, 'videoId'> & { src: string }) {
  const [failed, setFailed] = useState(false)
  // SSR image errors can finish before React attaches onError during hydration.
  const inspectImage = useCallback((image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalWidth === 0) setFailed(true)
  }, [])
  const height = Math.round(width * 9 / 16)
  const sx = {
    width: responsive ? { xs: width * 0.7, sm: width } : width,
    height: responsive ? 'auto' : height,
    aspectRatio: '16 / 9', objectFit: 'cover', flex: '0 0 auto',
    borderRadius: responsive ? 'var(--r-md)' : 'var(--r-sm)', bgcolor: 'var(--paper-2)',
  }
  return failed
    ? <Box component="span" aria-hidden="true" sx={{ ...sx, display: 'block' }} />
    : <Box component="img" ref={inspectImage} src={src} alt="" width={width} height={height}
      loading="lazy" decoding="async" onError={() => setFailed(true)} sx={sx} />
}
