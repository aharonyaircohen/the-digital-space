import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Card from '@mui/material/Card'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { continueLabel, type ContinueTarget } from '../../../progress/learner'
import { youtubeThumbnailUrl } from './video-lesson-url'

type ContinueLesson = { id: number; title: string; videoId?: string | null }

function Thumbnail({ videoId, width }: { videoId?: string | null; width: number }) {
  const src = videoId ? youtubeThumbnailUrl(videoId) : null
  if (!src) return null
  return <Box component="img" src={src} alt="" width={width} height={Math.round(width * 9 / 16)}
    loading="lazy" decoding="async" sx={{
      width: { xs: width * 0.7, sm: width }, height: 'auto', aspectRatio: '16 / 9', objectFit: 'cover',
      borderRadius: 1, flex: '0 0 auto', bgcolor: 'var(--paper-2)',
    }} />
}

/** Full-width continue card shown above the video recordings list. */
export function ContinueCard<T extends ContinueLesson>({ target, onOpen, reduceMotion }: {
  target: ContinueTarget<T>
  onOpen: (lesson: T) => void
  reduceMotion: boolean
}) {
  const label = continueLabel(target.lesson.title, target.timeLabel)
  return <Card component="section" variant="outlined" sx={{
    borderRadius: 'var(--r-md)', overflow: 'hidden', bgcolor: 'var(--paper)',
  }}>
    <ButtonBase component="button" type="button" onClick={() => onOpen(target.lesson)} aria-label={label} sx={{
      width: '100%', display: 'flex', alignItems: 'center', gap: { xs: 1.25, sm: 2 },
      p: { xs: 1.25, sm: 1.75 }, textAlign: 'start', justifyContent: 'flex-start',
      transition: reduceMotion ? 'none' : 'background-color 160ms ease',
      '&:hover': { bgcolor: 'var(--paper-2)' },
      '&:focus-visible': { outline: '3px solid var(--tds-focus-ring, var(--learner-focus-fallback))', outlineOffset: -3 },
    }}>
      <Thumbnail videoId={target.lesson.videoId} width={160} />
      <Typography component="span" sx={{ minWidth: 0, fontWeight: 700, lineHeight: 1.35 }}>
        {label}
      </Typography>
    </ButtonBase>
  </Card>
}

/** Compact thumbnail + minute hint for the my-courses video card. */
export function ContinueHint<T extends ContinueLesson>({ target }: { target: ContinueTarget<T> }) {
  return <Stack direction="row" sx={{ alignItems: 'center', gap: 1, mb: 1.25 }}>
    <Thumbnail videoId={target.lesson.videoId} width={72} />
    <Typography variant="body2" sx={{ minWidth: 0, fontWeight: 700, lineHeight: 1.35 }}>
      {continueLabel(target.lesson.title, target.timeLabel)}
    </Typography>
  </Stack>
}
