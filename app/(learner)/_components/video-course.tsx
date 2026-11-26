'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Link from '@mui/material/Link'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemButton from '@mui/material/ListItemButton'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { courseArt } from './course-art'
import { readVideoSelection, rememberVideoSelection, videoSelectionKey } from './video-selection'

type VideoLesson = { id: number; title: string; videoId: string }

export function VideoCourse({ courseId, learnerId, lessons, initialLessonId }: {
  courseId: number
  learnerId: number
  lessons: VideoLesson[]
  initialLessonId?: number
}) {
  const uid = useId()
  const playerHeading = useRef<HTMLHeadingElement>(null)
  const storageKey = videoSelectionKey(learnerId, courseId)
  const [choice, setChoice] = useState<{ key: string; id: number }>()
  const [activeKey, setActiveKey] = useState<string>()
  const [readyKey, setReadyKey] = useState<string>()
  // Keep the initial HTML deterministic and never load YouTube during restoration.
  useEffect(() => {
    const id = initialLessonId ?? readVideoSelection(storageKey)
    if (id !== null) setChoice({ key: storageKey, id })
    setReadyKey(storageKey)
  }, [storageKey, initialLessonId])

  const available = lessons.filter(({ videoId }) => /^[\w-]{11}$/.test(videoId))
  const selected = available.find(({ id }) => id === (choice?.key === storageKey ? choice.id : initialLessonId)) ?? available[0]
  if (!selected) return <Alert severity="info">עדיין אין סרטונים זמינים בקורס הזה.</Alert>
  const active = activeKey === storageKey
  const number = available.findIndex(({ id }) => id === selected.id) + 1
  const nextLesson = available[number]

  function choose(lesson: VideoLesson) {
    setChoice({ key: storageKey, id: lesson.id })
    rememberVideoSelection(storageKey, lesson.id)
    if (lesson.id !== selected?.id) {
      window.requestAnimationFrame(() => playerHeading.current?.focus())
    }
  }

  return <Box sx={{
    display: 'grid', gap: { xs: 2, md: 3 }, alignItems: 'start',
    gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 2.25fr) minmax(0, 1fr)' },
  }}>
    <Box component="section" aria-labelledby={`${uid}-playing`}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.25 }}>שיעור {number} מתוך {available.length}</Typography>
      <Typography ref={playerHeading} id={`${uid}-playing`} tabIndex={-1} component="h2" variant="h6"
        sx={{ fontSize: { xs: 18, sm: 22 }, mb: 1, fontWeight: 800, scrollMarginBlockStart: 12 }}>
        {selected.title}
      </Typography>
      <Box sx={{ ...courseArt, position: 'relative', minHeight: 200, width: '100%', maxWidth: '100%', minWidth: 0,
        aspectRatio: '16 / 9', borderRadius: 2 }}>
      {active ? (
        <Box component="iframe" key={selected.id}
          src={`https://www.youtube-nocookie.com/embed/${selected.videoId}?autoplay=1&playsinline=1`}
          title={`נגן וידאו: ${selected.title}`}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          sx={{ position: 'absolute', inset: 0, display: 'block', border: 0, width: '100%', height: '100%', borderRadius: 2, bgcolor: '#153b36' }} />
      ) : (
          <Stack sx={{ position: 'absolute', inset: 0, p: 2,
            alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 1.25 }}>
          <Button variant="contained" size="large" disabled={readyKey !== storageKey}
            sx={{
              bgcolor: 'background.default', color: 'primary.dark', minHeight: 56, px: 2.75,
              flexDirection: 'column', gap: 0.25, lineHeight: 1.25,
              '&:hover': { bgcolor: 'var(--tds-lesson-selected, #deeee3)' }, '&.Mui-disabled': { bgcolor: 'var(--tds-lesson-disabled, #e4ece7)', color: 'var(--tds-lesson-disabled-ink, #41635b)' },
            }}
            onClick={() => {
            setActiveKey(storageKey)
            setChoice({ key: storageKey, id: selected.id })
            rememberVideoSelection(storageKey, selected.id)
            window.requestAnimationFrame(() => playerHeading.current?.focus())
          }}>
            לצפייה בשיעור
            <Typography component="span" variant="caption" sx={{ fontWeight: 600 }}>דרך YouTube</Typography>
          </Button>
          </Stack>
      )}
      </Box>
      {active && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        הסרטון לא מתנגן?{' '}
        <Link href={`https://www.youtube.com/watch?v=${selected.videoId}`} target="_blank" rel="noopener noreferrer">
          פתיחה ב־YouTube (לשונית חדשה)
        </Link>
      </Typography>}
      {nextLesson && <Stack direction={{ xs: 'column', sm: 'row' }} sx={{
        mt: 1.5, alignItems: { xs: 'start', sm: 'center' }, gap: { xs: 0.5, sm: 1.25 },
      }}>
        <Button type="button" variant="outlined" disabled={readyKey !== storageKey}
          aria-describedby={`${uid}-next-title`} sx={{ minHeight: 44 }} onClick={() => choose(nextLesson)}>
          לשיעור הבא
        </Button>
        <Typography id={`${uid}-next-title`} component="span" variant="body2" color="text.secondary">
          {nextLesson.title}
        </Typography>
      </Stack>}
    </Box>

    <Box component="section" aria-labelledby={`${uid}-lessons`}>
      <Typography id={`${uid}-lessons`} component="h2" variant="h6" sx={{ mb: 1, fontWeight: 700 }}>שיעורי הווידאו</Typography>
      <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
        <List component="ol" disablePadding aria-labelledby={`${uid}-lessons`}>
          {available.map((lesson, index) => {
            const current = lesson.id === selected.id
            return <ListItem key={lesson.id} disablePadding divider={index < available.length - 1}>
              <ListItemButton component="button" type="button" selected={current} aria-pressed={current} disabled={readyKey !== storageKey}
                onClick={() => choose(lesson)}
                sx={{ minHeight: 50, width: '100%', gap: 1, py: 1, textAlign: 'start',
                  '&.Mui-selected': { bgcolor: 'var(--tds-lesson-selected, #deeee3)' }, '&.Mui-selected:hover': { bgcolor: 'var(--tds-lesson-selected-hover, #d4e9da)' },
                  '&:focus-visible': {
                    outline: '3px solid var(--tds-focus-ring, #936513)',
                    outlineOffset: -3,
                  } }}>
                <Box aria-hidden sx={{ display: 'grid', placeItems: 'center', width: 30, height: 30, flexShrink: 0,
                  borderRadius: '50%', bgcolor: 'var(--tds-lesson-badge, #e3eeeb)' }}>{index + 1}</Box>
                <Typography component="span" sx={{ minWidth: 0, flex: 1, fontWeight: current ? 700 : 500 }}>
                  {lesson.title}
                </Typography>
                {current && <Chip component="span" size="small" label="נבחר" aria-hidden />}
              </ListItemButton>
            </ListItem>
          })}
        </List>
      </Paper>
    </Box>
  </Box>
}
