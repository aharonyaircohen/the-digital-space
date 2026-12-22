'use client'

import { MobileLessonNavigation } from './mobile-lesson-navigation'
import {LessonPlacementSurveys} from './lesson-placement-surveys'
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import Drawer from '@mui/material/Drawer'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import ListItemButton from '@mui/material/ListItemButton'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import type { ProgressStatus, ProgressSummary } from '../../../progress/domain'
import {
  findContinueTarget, formatDurationLabel, recordingAriaLabel, recordingBadge, recordingStateLabel,
  rememberContinuePlayback, type ContinuePlayback,
} from '../../../progress/learner'
import {
  AUTO_NEXT_SECONDS, autoNextPlan, autoNextReady, autoNextRemaining, createPlaybackCaptureClock, rememberPlaybackPosition,
} from '../../../progress/playback'
import { CheckMark, LessonNumber } from './lesson-card'
import { isLessonComplete } from './lesson-outline-copy'
import { LessonProgress } from './lesson-progress'
import { ContinueCard } from './continue-lesson'
import { VideoThumbnail } from './video-thumbnail'
import { courseArt } from './course-art'
import { subscribeToHydration, useHydrated } from './use-hydrated'
import { readVideoSelection, rememberVideoSelection, videoSelectionKey } from './video-selection'
import {
  parseLessonFromSearch,
  decideHistoryAction,
  buildLessonUrl,
  computeSelectedIndex,
  getNextLesson,
  resolveSelectedLesson,
  shouldAdvanceAutoNext,
} from './video-lesson-url'
import { YouTubePlayer } from './youtube-player'
import { LessonBody } from './lesson-body'
import { LessonOutline } from './lesson-outline'
import { LessonNavigation, plainLessonClick } from './lesson-navigation'
import { lessonHref, type LessonTarget } from './lesson-presentation'
import type { Lesson } from '../../../payload-types'

type VideoLesson = {
  id: number
  title: string
  videoId: string
  // Approved written copy renders beside the video in a video course.
  body?: Lesson['body']
  durationSeconds?: number | null
  publishAt?: string | null
  createdAt?: string | null
}

export function VideoCourse({ courseId, learnerId, lessons, outline, initialLessonId, progress, playbackSeconds, playback, statuses = {} }: {
  courseId: number
  learnerId: number
  lessons: VideoLesson[]
  outline?: (LessonTarget & Partial<Omit<VideoLesson, 'videoId'>>)[]
  initialLessonId?: number
  progress: ProgressSummary
  playbackSeconds: Record<number, number>
  playback: ContinuePlayback[]
  statuses?: Record<number, ProgressStatus>
}) {
  const uid = useId()
  const lessonsTrigger = useRef<HTMLButtonElement>(null)
  const restoreLesson = useRef(false)
  const desktop = useMediaQuery(useTheme().breakpoints.up('md'))
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [lessonsOpen, setLessonsOpen] = useState(false)
  // Close the user's open drawer when the external media query switches to desktop.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset persistent mobile state on viewport change.
  useEffect(() => { if (desktop) setLessonsOpen(false) }, [desktop])
  const playerHeading = useRef<HTMLHeadingElement>(null)
  const storageKey = videoSelectionKey(learnerId, courseId)
  const [activeKey, setActiveKey] = useState<string>()
  const ready = useHydrated()
  const [summary, setSummary] = useState(progress)
  const [captureClock] = useState(createPlaybackCaptureClock)
  const [savedPositions, setSavedPositions] = useState(playbackSeconds)
  // Live continue records: a position save moves this lesson's recency forward.
  const [continuePlayback, setContinuePlayback] = useState<readonly ContinuePlayback[]>(playback)
  // Badge status follows the applied progress results, not only the initial prop.
  const [liveStatuses, setLiveStatuses] = useState(statuses)
  // Freeze the 48-hour "new" window once per mount; the pure helper still takes it as an argument.
  const [nowMs] = useState(() => Date.now())
  const router = useRouter()
  const searchParams = useSearchParams()
  // Restore after hydration without loading YouTube or mutating storage.
  const restored = useSyncExternalStore(subscribeToHydration,
    () => initialLessonId ?? readVideoSelection(storageKey),
    () => initialLessonId ?? null)

  const courseLessons = outline ?? lessons
  const available = lessons.filter(({ videoId }) => /^[\w-]{11}$/.test(videoId))
  const urlLesson = parseLessonFromSearch(searchParams)
  const hasUrlLessonParam = searchParams.has('lesson')

  // Committed search params select the lesson; restoration is only a no-param fallback.
  const selected = resolveSelectedLesson(urlLesson, restored, available)
  const selectedId = selected?.id

  // The card follows in-session position saves (position plus capture time),
  // so finishing the recording hides it and a newer lesson takes over.
  const playbackByLesson = new Map(continuePlayback.map(record => [record.lessonId, record]))
  const continueTarget = findContinueTarget(available, summary.completedLessonIds,
    available.map(lesson => {
      const record = playbackByLesson.get(lesson.id)
      return {
        lessonId: lesson.id,
        positionSeconds: Object.hasOwn(savedPositions, lesson.id)
          ? savedPositions[lesson.id] : record?.positionSeconds,
        lastPositionCapturedAt: record?.lastPositionCapturedAt,
        lastViewedAt: record?.lastViewedAt,
      }
    }))

  const [autoNext, setAutoNext] = useState<{ lesson: VideoLesson; deadline: number } | null>(null)
  const [autoNextLeft, setAutoNextLeft] = useState(AUTO_NEXT_SECONDS)
  const cancelAutoNext = useRef<HTMLButtonElement>(null)
  const nextLessonButton = useRef<HTMLAnchorElement>(null)
  const hasHydratedWithUrl = useRef(hasUrlLessonParam)
  // Track which lesson started the auto-next countdown, so we can cancel if selection changes.
  const autoNextStartingLessonId = useRef<number | null>(null)

  const cancelAutoNextAndRestoreFocus = useCallback(() => {
    setAutoNext(null)
    window.requestAnimationFrame(() => (nextLessonButton.current ?? playerHeading.current)?.focus())
  }, [])
  // PLAYING also fires on the first autoplay, so only cancel when an overlay is actually pending.
  const cancelAutoNextIfPending = useCallback(() => {
    if (autoNext) cancelAutoNextAndRestoreFocus()
  }, [autoNext, cancelAutoNextAndRestoreFocus])

  function choose(lesson: VideoLesson, fromDrawer = false) {
    setAutoNext(null)
    rememberVideoSelection(storageKey, lesson.id)

    // Update URL to reflect the selection
    const action = decideHistoryAction(urlLesson, lesson.id, hasUrlLessonParam)
    if (action === 'push') {
      router.push(buildLessonUrl(courseId, lesson.id), { scroll: false })
    } else if (action === 'replace') {
      router.replace(buildLessonUrl(courseId, lesson.id), { scroll: false })
      hasHydratedWithUrl.current = true
    }
    // action === 'none' means URL already matches; do nothing

    if (fromDrawer) {
      restoreLesson.current = lesson.id !== selectedId
      setLessonsOpen(false)
    }
  }

  // Selection commits, including Back/Forward, own focus rather than the departing lesson.
  const lastSelected = useRef(selectedId)
  const returningToCourse = useRef(false)
  const routeSearch = searchParams.toString()
  useEffect(() => {
    if (returningToCourse.current && !hasUrlLessonParam) {
      returningToCourse.current = false
      document.getElementById(`course-heading-${courseId}`)?.focus()
      document.getElementById(`course-heading-${courseId}`)?.scrollIntoView({ block: 'start' })
    } else if (lastSelected.current !== selectedId) {
      playerHeading.current?.focus()
      playerHeading.current?.scrollIntoView({ block: 'start' })
    }
    lastSelected.current = selectedId
  }, [selectedId, hasUrlLessonParam, courseId, routeSearch])

  // On first hydration without ?lesson=, replace the URL with the selected lesson
  // so the page can be bookmarked. This runs once after hydration.
  useEffect(() => {
    if (!ready) return
    if (!hasUrlLessonParam && !hasHydratedWithUrl.current && selectedId != null) {
      router.replace(buildLessonUrl(courseId, selectedId, window.location.hash), { scroll: false })
      hasHydratedWithUrl.current = true
    }
  }, [ready, hasUrlLessonParam, courseId, selectedId, router])

  useEffect(() => {
    if (autoNext) cancelAutoNext.current?.focus()
  }, [autoNext])
  // The overlay is nonmodal, so Escape must work even after focus leaves it.
  useEffect(() => {
    if (!autoNext) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancelAutoNextAndRestoreFocus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [autoNext, cancelAutoNextAndRestoreFocus])
  useEffect(() => {
    if (!autoNext) return
    // autoNextStartingLessonId.current is set in handleEnded() when the countdown is armed.
    // It holds the lesson that ENDED (the starting lesson), not the destination.
    const tick = () => {
      const now = Date.now()
      // Cancel if the selected lesson is no longer the one that started the countdown.
      if (!shouldAdvanceAutoNext(selected, autoNextStartingLessonId.current)) {
        setAutoNext(null)
        autoNextStartingLessonId.current = null
        return
      }
      if (autoNextReady(autoNext.deadline, now, false)) {
        const lesson = autoNext.lesson
        setAutoNext(null)
        autoNextStartingLessonId.current = null
        rememberVideoSelection(storageKey, lesson.id)
        setActiveKey(storageKey)
        // Update URL for auto-next advancement
        const action = decideHistoryAction(urlLesson, lesson.id, hasUrlLessonParam)
        if (action === 'push') {
          router.push(buildLessonUrl(courseId, lesson.id), { scroll: false })
        } else if (action === 'replace') {
          router.replace(buildLessonUrl(courseId, lesson.id), { scroll: false })
          hasHydratedWithUrl.current = true
        }
        return
      }
      setAutoNextLeft(autoNextRemaining(autoNext.deadline, now))
    }
    const timer = setInterval(tick, 250)
    return () => {
      clearInterval(timer)
      autoNextStartingLessonId.current = null
    }
  }, [autoNext, storageKey, urlLesson, hasUrlLessonParam, courseId, router, selected])

  const active = activeKey === storageKey

  // Compute number and nextLesson unconditionally using pure helpers that handle undefined selected.
  // This keeps all hooks unconditional (before any early return).
  const number = computeSelectedIndex(available, selected)
  const nextLesson = getNextLesson(available, selected)

  // Prefetch the next lesson's URL for faster navigation
  useEffect(() => {
    if (nextLesson) {
      router.prefetch(buildLessonUrl(courseId, nextLesson.id))
    }
  }, [nextLesson, courseId, router])

  // Released written units remain discoverable even before any video is available.
  if (!selected && available.length === 0 && courseLessons.length > 0) return <LessonOutline
    courseId={courseId} lessons={courseLessons} completedLessonIds={summary.completedLessonIds} />

  // Empty state: no playable recordings — render after all hooks.
  if (!selected) return <Alert severity="info">עדיין אין סרטונים זמינים בקורס הזה.</Alert>

  function handleEnded() {
    if (!selected) return
    const plan = autoNextPlan(!!nextLesson, Date.now())
    if (!plan || !nextLesson) return
    // Record the lesson that just ended (the starting lesson), so we can cancel
    // if the user changes selection before the countdown expires.
    autoNextStartingLessonId.current = selected.id
    setAutoNextLeft(AUTO_NEXT_SECONDS)
    setAutoNext({ lesson: nextLesson, deadline: plan.deadline })
  }

  function lessonList(fromDrawer: boolean) {
    if (!selected) return null
    const label = `${uid}-lessons-${fromDrawer ? 'drawer' : 'desktop'}`
    return <Box component="ol" aria-labelledby={label} sx={{
      m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1.25,
    }}>
      {courseLessons.map((lesson, index) => {
        const current = lesson.id === selected.id
        const done = isLessonComplete(summary.completedLessonIds, lesson.id)
        const badge = recordingBadge({
          completed: done, status: liveStatuses[lesson.id], positionSeconds: savedPositions[lesson.id] ?? 0,
          publishAt: lesson.publishAt, createdAt: lesson.createdAt, now: nowMs,
        })
        const duration = formatDurationLabel(lesson.durationSeconds)
        const ariaLabel = recordingAriaLabel(lesson.title, badge, duration, { index: index + 1, current })
        const video = available.find(item => item.id === lesson.id)
        if (!video) return <Card component="li" key={lesson.id} variant="outlined" sx={{ borderRadius: 'var(--r-md)' }}>
          <ListItemButton component="a" href={lessonHref(courseId, lesson)} aria-label={ariaLabel}
            onClick={event => { if (plainLessonClick(event)) { setAutoNext(null); setLessonsOpen(false) } }}
            sx={{ minHeight: 50, textAlign: 'start', overflowWrap: 'anywhere' }}>
            <LessonNumber index={index + 1} />{' '}<Typography component="span">{lesson.title}</Typography>
          </ListItemButton>
        </Card>
        return <Card component="li" key={lesson.id} variant="outlined" sx={{ borderRadius: 'var(--r-md)' }}>
          <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
            <ListItemButton component="button" type="button" selected={current} aria-pressed={current} aria-current={current ? 'step' : undefined} disabled={!ready}
              aria-label={ariaLabel}
              onClick={() => choose(video, fromDrawer)}
              sx={{ minHeight: 50, width: '100%', flexWrap: 'wrap', gap: 1, py: 1.5, px: 2, textAlign: 'start',
                '&.Mui-selected': { bgcolor: 'var(--tds-lesson-selected, var(--learner-lesson-selected-fallback))' }, '&.Mui-selected:hover': { bgcolor: 'var(--tds-lesson-selected-hover, var(--learner-lesson-selected-hover-fallback))' },
                '&:focus-visible': {
                  outline: '3px solid var(--tds-focus-ring, var(--learner-focus-fallback))',
                  outlineOffset: -3,
                } }}>
              <VideoThumbnail videoId={lesson.videoId} width={80} />
              <LessonNumber index={index + 1} />{' '}
              {done && <CheckMark />}
              <Typography component="span" sx={{ minWidth: 'min(100%, 8rem)', flex: '1 1 auto', overflowWrap: 'normal', wordBreak: 'normal', fontWeight: current ? 700 : 500 }}>
                {lesson.title}
              </Typography>
              {duration && <>{' '}<Typography component="span" variant="caption" color="text.secondary"
                sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {duration}
              </Typography></>}
              {badge === 'in_progress' && <>{' '}<Chip component="span" size="small" label={recordingStateLabel(badge)} /></>}
              {badge === 'new' && <>{' '}<Chip component="span" size="small" label={recordingStateLabel(badge)} /></>}
              {current && <>{' '}<Chip component="span" size="small" label="שיעור נוכחי" aria-hidden /></>}
            </ListItemButton>
          </CardContent>
        </Card>
      })}
    </Box>
  }

  return <Box sx={{
    display: 'grid', gap: { xs: 2, md: 3 }, alignItems: 'start',
    gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) minmax(0, 2.25fr)' },
    // Mobile discovery precedes optional resume content; desktop retains its two-column outline.
    gridTemplateAreas: continueTarget
      ? { xs: '"navigation" "continue" "player"', md: '"continue continue" "lessons player"' }
      : { xs: '"navigation" "player"', md: '"lessons player"' },
  }}>
    <Box sx={{ gridArea: 'navigation', display: { xs: 'block', md: 'none' }, minWidth: 0 }}>
      <MobileLessonNavigation triggerRef={lessonsTrigger} open={lessonsOpen && !desktop} ready={ready}
        onOpen={() => { restoreLesson.current = false; setLessonsOpen(true) }}
        position={courseLessons.findIndex(item => item.id === selected.id) + 1 || number} total={courseLessons.length} />
    </Box>
    {continueTarget && <Box sx={{ gridArea: 'continue', minWidth: 0 }}>
      <ContinueCard target={continueTarget} onOpen={lesson => choose(lesson)} reduceMotion={reduceMotion} />
    </Box>}
    <Box component="section" sx={{ gridArea: 'player', minWidth: 0 }} aria-labelledby={`${uid}-playing`}>
      <Typography ref={playerHeading} id={`${uid}-playing`} tabIndex={-1} component="h2" variant="h6"
        sx={{
          fontFamily: 'var(--font-heading)', fontSize: 'var(--fs-h3)', fontWeight: 500,
          lineHeight: 'var(--lh-heading)', mb: 'var(--s-3)', scrollMarginBlockStart: courseId === 4 ? 'calc(var(--site-header-height) + var(--s-3))' : 'var(--s-3)',
        }}>
        {selected.title}
      </Typography>
      <Stack direction="row" sx={{ display: { xs: 'none', md: 'flex' }, gap: 'var(--s-3)', alignItems: 'center', mb: 'var(--s-4)' }}>
        <Typography variant="body2" color="text.secondary" sx={{ fontSize: 'var(--fs-small)' }}>שיעור {courseLessons.findIndex(item => item.id === selected.id) + 1 || number} מתוך {courseLessons.length}</Typography>
      </Stack>
      <Box sx={{ ...courseArt, position: 'relative', minHeight: 0, height: 'auto', width: '100%', maxWidth: '100%', minWidth: 0,
        aspectRatio: '16 / 9', borderRadius: 'var(--r-md)' }}>
      {active ? (
        <>
          <YouTubePlayer key={selected.id} courseId={courseId} lessonId={selected.id} videoId={selected.videoId}
            title={selected.title} captureClock={captureClock} startSeconds={savedPositions[selected.id] ?? 0}
            onPosition={(lessonId, seconds, capturedAt) => {
              setSavedPositions(current => rememberPlaybackPosition(current, lessonId, seconds))
              setContinuePlayback(current => rememberContinuePlayback(current, lessonId, seconds,
                new Date(capturedAt).toISOString()))
            }}
            onEnded={handleEnded}
            onPlaying={cancelAutoNextIfPending} />
          {autoNext && <Box role="dialog" aria-labelledby={`${uid}-auto-next`} sx={{
            position: 'absolute', insetInline: 8, bottom: 8, zIndex: 2, p: 1.5, borderRadius: 'var(--r-lg)',
            bgcolor: 'var(--paper)', color: 'var(--ink)', boxShadow: 'var(--sh-card)', display: 'grid', gap: 0.75,
            '--mui-palette-text-primary': 'var(--ink)',
            '--mui-palette-text-secondary': 'var(--ink-muted)',
            '--focus': 'var(--focus-on-paper, var(--learner-paper-focus-fallback))',
            '--tds-focus-ring': 'var(--focus-on-paper, var(--learner-paper-focus-fallback))',
          }}>
            <Typography id={`${uid}-auto-next`} component="p" sx={{ fontWeight: 700 }}>לשיעור הבא</Typography>
            <Typography component="p" variant="body2" color="text.secondary">{autoNext.lesson.title}</Typography>
            <Typography component="p" role="status" aria-live="polite" aria-atomic="true" variant="body2">
              השיעור הבא ייפתח בעוד {autoNextLeft} שניות
            </Typography>
            <Box aria-hidden sx={{ height: 3, bgcolor: 'divider', borderRadius: 'var(--r-lg)', overflow: 'hidden' }}>
              <Box sx={{
                height: '100%', bgcolor: 'primary.main', width: `${(autoNextLeft / AUTO_NEXT_SECONDS) * 100}%`,
                transition: reduceMotion ? 'none' : 'width 250ms linear',
              }} />
            </Box>
            <Button ref={cancelAutoNext} type="button" variant="outlined" onClick={cancelAutoNextAndRestoreFocus}
              sx={{ minHeight: 44, justifySelf: 'start', color: 'var(--ink)', borderColor: 'var(--line-paper-ui)',
                '&:hover': { borderColor: 'var(--ink)', bgcolor: 'var(--paper-2)' },
                '&.Mui-focusVisible': { outline: '3px solid var(--tds-focus-ring, var(--learner-focus-fallback))', outlineOffset: 2 },
              }}>ביטול</Button>
          </Box>}
        </>
      ) : (
          <Stack sx={{ position: 'absolute', inset: 0, p: 2,
            alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 1.25 }}>
          <Button variant="contained" size="large" disabled={!ready}
            sx={{
              // The art behind this button is always dark, even on a light shell.
              '--focus': 'var(--gold)', '--tds-focus-ring': 'var(--gold)',
              bgcolor: 'var(--paper)', color: 'var(--ink)', minHeight: 56, px: 2.75,
              flexDirection: 'column', gap: 0.25, lineHeight: 1.25,
              '&:hover': { bgcolor: 'var(--tds-lesson-selected, var(--learner-lesson-selected-fallback))' }, '&.Mui-disabled': { bgcolor: 'var(--tds-lesson-disabled, var(--learner-lesson-disabled-fallback))', color: 'var(--tds-lesson-disabled-ink, var(--learner-lesson-disabled-ink-fallback))' },
            }}
            onClick={() => {
            setActiveKey(storageKey)
            // "לצפייה בשיעור" activates the current recording — must not add a history entry
            window.requestAnimationFrame(() => playerHeading.current?.focus())
          }}>
            לצפייה בשיעור
          </Button>
          </Stack>
      )}
      </Box>
      <LessonBody body={selected.body} afterMedia />
      <LessonPlacementSurveys course={courseId} lesson={selected.id} />
      {ready && <LessonProgress key={selected.id} courseId={courseId} lessonId={selected.id} initial={summary}
        onSummary={setSummary}
        onStatus={(lessonId, status) => setLiveStatuses(current => ({...current, [lessonId]: status}))} />}
      <LessonNavigation courseId={courseId} currentId={selected.id} lessons={courseLessons} nextRef={nextLessonButton}
        onNavigate={(event, target) => {
          const video = available.find(lesson => lesson.id === target.id)
          setAutoNext(null)
          setLessonsOpen(false)
          if (ready && video) { event.preventDefault(); choose(video) }
        }}
        onCourseReturn={event => {
          if (!ready) return
          event.preventDefault()
          setAutoNext(null)
          setLessonsOpen(false)
          autoNextStartingLessonId.current = null
          returningToCourse.current = true
          if (!hasUrlLessonParam) {
            document.getElementById(`course-heading-${courseId}`)?.focus()
            document.getElementById(`course-heading-${courseId}`)?.scrollIntoView({ block: 'start' })
            returningToCourse.current = false
          } else router.push(`/learn/${courseId}`, { scroll: false })
        }} />
    </Box>

    <Box component="section" aria-labelledby={`${uid}-lessons-desktop`}
      sx={{ gridArea: 'lessons', display: { xs: 'none', md: 'block' }, minWidth: 0,
        // Course 4 desktop outline scrolls independently beneath the shared header.
        ...(courseId === 4 ? { '@media (min-width: 1280px)': {
          position: 'sticky', top: 'calc(var(--site-header-height) + var(--s-4))',
          maxHeight: 'calc(100dvh - var(--site-header-height) - 2 * var(--s-4))',
          overflowY: 'auto', overscrollBehavior: 'contain', scrollbarGutter: 'stable',
          scrollPaddingBlock: 'var(--s-2)', p: 'var(--s-1)',
        } } : {}),
      }}>
      <Typography id={`${uid}-lessons-desktop`} component="h2" variant="h6" sx={{ mb: 1, fontWeight: 700 }}>שיעורי הווידאו</Typography>
      {lessonList(false)}
    </Box>
    <Drawer anchor="left" open={lessonsOpen && !desktop} onClose={() => setLessonsOpen(false)}
      transitionDuration={reduceMotion ? 0 : 250}
      ModalProps={{ disableRestoreFocus: true }} slotProps={{
        paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': `${uid}-lessons-drawer`,
          sx: { width: 'min(330px, 92vw)', maxWidth: '100vw', minWidth: 0, boxSizing: 'border-box', p: 2, overflow: 'hidden', gap: 1 } },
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