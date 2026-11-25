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

type VideoLesson = { id: number; title: string; videoId: string }

export function VideoCourse({ courseId, learnerId, lessons }: {
  courseId: number
  learnerId: number
  lessons: VideoLesson[]
}) {
  const uid = useId()
  const playerHeading = useRef<HTMLHeadingElement>(null)
  const storageKey = `course-hub:video-selection:v1:${learnerId}:${courseId}`
  const [choice, setChoice] = useState<{ key: string; id: number }>()
  const [activeKey, setActiveKey] = useState<string>()
  // Keep the initial HTML deterministic and never load YouTube during restoration.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey)
      if (saved && /^[1-9]\d{0,14}$/.test(saved)) {
        setChoice({ key: storageKey, id: Number(saved) })
      }
    } catch {
      // The course remains usable when storage is blocked.
    }
  }, [storageKey])

  const available = lessons.filter(({ videoId }) => /^[\w-]{11}$/.test(videoId))
  const selected = available.find(({ id }) => choice?.key === storageKey && choice.id === id) ?? available[0]
  if (!selected) return <Alert severity="info">עדיין אין סרטונים זמינים בקורס הזה.</Alert>
  const active = activeKey === storageKey

  function choose(lesson: VideoLesson) {
    setChoice({ key: storageKey, id: lesson.id })
    try {
      window.localStorage.setItem(storageKey, String(lesson.id))
    } catch {
      // Remembering the selection is optional.
    }
    if (lesson.id !== selected?.id) {
      window.requestAnimationFrame(() => playerHeading.current?.focus())
    }
  }

  return <Box sx={{
    display: 'grid', gap: 3, alignItems: 'start',
    gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 2.25fr) minmax(0, 1fr)' },
  }}>
    <Paper component="section" aria-labelledby={`${uid}-playing`} variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 } }}>
      <Typography ref={playerHeading} id={`${uid}-playing`} tabIndex={-1} component="h2" variant="h6"
        sx={{ mb: 1.5, fontWeight: 700, scrollMarginBlockStart: 16 }}>
        {selected.title}
      </Typography>
      {active ? (
        <Box component="iframe" key={selected.id}
          src={`https://www.youtube-nocookie.com/embed/${selected.videoId}?autoplay=1&playsinline=1`}
          title={`נגן וידאו: ${selected.title}`}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          sx={{ display: 'block', border: 0, width: '100%', aspectRatio: '16 / 9', minHeight: 200, borderRadius: 2, bgcolor: '#152829' }} />
      ) : (
        <Stack sx={{ bgcolor: '#e9f1ee', borderRadius: 2, minHeight: 200, aspectRatio: { sm: '16 / 9' }, p: 2,
          alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 1.25 }}>
          <Button variant="contained" size="large" onClick={() => {
            setActiveKey(storageKey)
            window.requestAnimationFrame(() => playerHeading.current?.focus())
          }}>
            טעינת נגן YouTube
          </Button>
          <Typography variant="body2" color="text.secondary">
            הנגן החיצוני ייטען רק בלחיצה על הכפתור.
          </Typography>
        </Stack>
      )}
      {active && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        הסרטון לא מתנגן?{' '}
        <Link href={`https://www.youtube.com/watch?v=${selected.videoId}`} target="_blank" rel="noopener noreferrer">
          צפייה ב-YouTube (נפתח בכרטיסייה חדשה)
        </Link>
      </Typography>}
    </Paper>

    <Box component="section" aria-labelledby={`${uid}-lessons`}>
      <Typography id={`${uid}-lessons`} component="h2" variant="h6" sx={{ mb: 1, fontWeight: 700 }}>שיעורי הווידאו</Typography>
      <Paper variant="outlined">
        <List component="ol" disablePadding aria-labelledby={`${uid}-lessons`}>
          {available.map((lesson, index) => {
            const current = lesson.id === selected.id
            return <ListItem key={lesson.id} disablePadding divider={index < available.length - 1}>
              <ListItemButton component="button" type="button" selected={current} aria-pressed={current}
                onClick={() => choose(lesson)}
                sx={{ minHeight: 50, width: '100%', gap: 1, py: 1, textAlign: 'start' }}>
                <Box aria-hidden sx={{ display: 'grid', placeItems: 'center', width: 30, height: 30, flexShrink: 0,
                  borderRadius: '50%', bgcolor: '#e3eeeb' }}>{index + 1}</Box>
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
