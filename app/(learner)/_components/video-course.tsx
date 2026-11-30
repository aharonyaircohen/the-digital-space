'use client'

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import Drawer from '@mui/material/Drawer'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import Link from '@mui/material/Link'
import ListItemButton from '@mui/material/ListItemButton'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import type { ProgressSummary } from '../../../progress/domain'
import { CheckMark, LessonNumber } from './lesson-card'
import { isLessonComplete } from './lesson-outline-copy'
import { LessonProgress } from './lesson-progress'
import { BackTo } from './back-to'
import { courseArt } from './course-art'
import { subscribeToHydration, useHydrated } from './use-hydrated'
import { readVideoSelection, rememberVideoSelection, videoSelectionKey } from './video-selection'

type VideoLesson = { id: number; title: string; videoId: string }

export function VideoCourse({ courseId, learnerId, lessons, initialLessonId, progress }: {
  courseId: number
  learnerId: number
  lessons: VideoLesson[]
  initialLessonId?: number
  progress: ProgressSummary
}) {
  const uid = useId()
  const lessonsTrigger = useRef<HTMLButtonElement>(null)
  const restoreLesson = useRef(false)
  const desktop = useMediaQuery(useTheme().breakpoints.up('md'))
  const [lessonsOpen, setLessonsOpen] = useState(false)
  // Close the user's open drawer when the external media query switches to desktop.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset persistent mobile state on viewport change.
  useEffect(() => { if (desktop) setLessonsOpen(false) }, [desktop])
  const playerHeading = useRef<HTMLHeadingElement>(null)
  const storageKey = videoSelectionKey(learnerId, courseId)
  const [choice, setChoice] = useState<{ key: string; id: number }>()
  const [activeKey, setActiveKey] = useState<string>()
  const ready = useHydrated()
  const [summary, setSummary] = useState(progress)
  // Restore after hydration without loading YouTube or mutating storage.
  const restored = useSyncExternalStore(subscribeToHydration,
    () => initialLessonId ?? readVideoSelection(storageKey),
    () => initialLessonId ?? null)

  const available = lessons.filter(({ videoId }) => /^[\w-]{11}$/.test(videoId))
  const selected = available.find(({ id }) => id === (choice?.key === storageKey ? choice.id : restored)) ?? available[0]
  if (!selected) return <Alert severity="info">עדיין אין סרטונים זמינים בקורס הזה.</Alert>
  const active = activeKey === storageKey
  const number = available.findIndex(({ id }) => id === selected.id) + 1
  const nextLesson = available[number]

  function choose(lesson: VideoLesson, fromDrawer = false) {
    setChoice({ key: storageKey, id: lesson.id })
    rememberVideoSelection(storageKey, lesson.id)
    if (fromDrawer) {
      restoreLesson.current = lesson.id !== selected?.id
      setLessonsOpen(false)
    } else if (lesson.id !== selected?.id) {
      window.requestAnimationFrame(() => playerHeading.current?.focus())
    }
  }

  function lessonList(fromDrawer: boolean) {
    const label = `${uid}-lessons-${fromDrawer ? 'drawer' : 'desktop'}`
    return <Box component="ol" aria-labelledby={label} sx={{
      m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1.25,
    }}>
      {available.map((lesson, index) => {
        const current = lesson.id === selected.id
        const done = isLessonComplete(summary.completedLessonIds, lesson.id)
        return <Card component="li" key={lesson.id} variant="outlined" sx={{ borderRadius: 'var(--r-md)' }}>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
            <ListItemButton component="button" type="button" selected={current} aria-pressed={current} aria-current={current ? 'step' : undefined} disabled={!ready}
              aria-label={done ? `${lesson.title}, הושלם` : undefined}
              onClick={() => choose(lesson, fromDrawer)}
              sx={{ minHeight: 50, width: '100%', flexWrap: 'wrap', gap: 1, py: 1.5, px: 2, textAlign: 'start',
                '&.Mui-selected': { bgcolor: 'var(--tds-lesson-selected, #deeee3)' }, '&.Mui-selected:hover': { bgcolor: 'var(--tds-lesson-selected-hover, #d4e9da)' },
                '&:focus-visible': {
                  outline: '3px solid var(--tds-focus-ring, #936513)',
                  outlineOffset: -3,
                } }}>
              <LessonNumber index={index + 1} />
              {done && <CheckMark />}
              <Typography component="span" sx={{ minWidth: 0, flex: 1, fontWeight: current ? 700 : 500 }}>
                {lesson.title}
              </Typography>
              {current && <Chip component="span" size="small" label="שיעור נוכחי" aria-hidden />}
            </ListItemButton>
          </CardContent>
        </Card>
      })}
    </Box>
  }

  return <Box sx={{
    display: 'grid', gap: { xs: 2, md: 3 }, alignItems: 'start',
    gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) minmax(0, 2.25fr)' },
    gridTemplateAreas: { xs: '"player"', md: '"lessons player"' },
  }}>
    <Box component="section" sx={{ gridArea: 'player', minWidth: 0 }} aria-labelledby={`${uid}-playing`}>
      <Typography ref={playerHeading} id={`${uid}-playing`} tabIndex={-1} component="h2" variant="h6"
        sx={{ fontSize: { xs: 18, sm: 22 }, mb: 1, fontWeight: 800, scrollMarginBlockStart: 12 }}>
        {selected.title}
      </Typography>
      <Stack direction="row" sx={{ gap: 1, alignItems: 'center', mb: 1 }}>
        <Typography variant="body2" color="text.secondary">שיעור {number} מתוך {available.length}</Typography>
        <Button aria-haspopup="dialog" aria-expanded={lessonsOpen && !desktop} ref={lessonsTrigger}
          variant="outlined" disabled={!ready} onClick={() => { restoreLesson.current = false; setLessonsOpen(true) }}
          sx={{ minHeight: 44, display: { xs: 'inline-flex', md: 'none' } }}>שיעורים</Button>
      </Stack>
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
          <Button variant="contained" size="large" disabled={!ready}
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
      {ready && <LessonProgress key={selected.id} courseId={courseId} lessonId={selected.id} initial={summary} onSummary={setSummary} />}
      {nextLesson && <Stack direction={{ xs: 'column', sm: 'row' }} sx={{
        mt: 1.5, alignItems: { xs: 'start', sm: 'center' }, gap: { xs: 0.5, sm: 1.25 },
      }}>
        <Button type="button" variant="contained" disableElevation disabled={!ready}
          aria-describedby={`${uid}-next-title`} sx={{ minHeight: 44 }} onClick={() => choose(nextLesson)}>
          לשיעור הבא
        </Button>
        <Typography id={`${uid}-next-title`} component="span" variant="body2" color="text.secondary">
          {nextLesson.title}
        </Typography>
      </Stack>}
      <Box sx={{ mt: 2 }}><BackTo href="/learn">לקורסים שלי</BackTo></Box>
    </Box>

    <Box component="section" aria-labelledby={`${uid}-lessons-desktop`}
      sx={{ gridArea: 'lessons', display: { xs: 'none', md: 'block' }, minWidth: 0 }}>
      <Typography id={`${uid}-lessons-desktop`} component="h2" variant="h6" sx={{ mb: 1, fontWeight: 700 }}>שיעורי הווידאו</Typography>
      {lessonList(false)}
    </Box>
    <Drawer anchor="left" open={lessonsOpen && !desktop} onClose={() => setLessonsOpen(false)}
      ModalProps={{ disableRestoreFocus: true }} slotProps={{
        paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': `${uid}-lessons-drawer`, dir: 'rtl',
          sx: { width: 'min(330px, 92vw)', boxSizing: 'border-box', p: 2, overflow: 'hidden', gap: 1 } },
        transition: { onExited: () => {
          if (restoreLesson.current || desktop) playerHeading.current?.focus()
          else lessonsTrigger.current?.focus()
        } },
      }}>
      <Stack direction="row" sx={{ flex: '0 0 auto', justifyContent: 'space-between', alignItems: 'center' }}>
        <Typography id={`${uid}-lessons-drawer`} component="h2" variant="h6">שיעורי הווידאו</Typography>
        {/* eslint-disable-next-line jsx-a11y/no-autofocus -- Focus the close control only after the user opens the modal. */}
        <Button autoFocus onClick={() => setLessonsOpen(false)} sx={{ minHeight: 44 }}>סגירת שיעורים</Button>
      </Stack>
      <Box sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain' }}>
        {lessonList(true)}
      </Box>
    </Drawer>
  </Box>
}
