'use client'

import { useId, useRef, useState } from 'react'
import { useHydrated } from '../../../_components/use-hydrated'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Drawer from '@mui/material/Drawer'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'

const lessons = ['פתיחה לקורס', 'שיעור וידאו שני', 'שיעור וידאו שלישי']

/** Private storyboard specimen. No account data or external media. */
export function StoryboardLessonNav() {
  const id = useId()
  const lessonHeading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreTo = useRef<'trigger' | 'lesson'>('trigger')
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState(0)
  const ready = useHydrated()

  function choose(index: number) {
    setChosen(index)
    requestAnimationFrame(() => lessonHeading.current?.focus())
  }

  function closeDrawer(next?: number) {
    const changed = next !== undefined && next !== chosen
    if (changed) setChosen(next)
    restoreTo.current = changed ? 'lesson' : 'trigger'
    setOpen(false)
  }

  function renderList(size: 'wide' | 'drawer') {
    const label = id + '-list-' + size
    return <Paper component="nav" aria-labelledby={label} variant="outlined" sx={{ p: 2 }}>
      {size !== 'drawer' && <Typography id={label} component="h2" variant="h6">שיעורי הקורס</Typography>}
      <Box component="ol" sx={{ pl: 3 }}>
        {lessons.map((title, index) => <li key={title}>
          <Button fullWidth disabled={!ready} aria-pressed={index === chosen} aria-current={index === chosen ? 'step' : undefined} onClick={() => size === 'drawer' ? closeDrawer(index) : choose(index)}
            variant={index === chosen ? 'contained' : 'text'} sx={{ minHeight: 44, justifyContent: 'start', textAlign: 'start',
              '&:focus-visible': {outline: '3px solid var(--tds-focus-ring, var(--learner-focus-fallback))', outlineOffset: -3},
            }}>
            {title}{index === chosen ? ' · שיעור נוכחי' : ''}
          </Button>
        </li>)}
      </Box>
    </Paper>
  }

  function renderWatch(size: 'mobile' | 'wide') {
    const next = id + '-next-' + size
    return <Box data-storyboard-watch={size}>
      <Paper variant="outlined" aria-hidden="true" sx={{
        minHeight: { xs: 185, md: 285 }, background: 'linear-gradient(160deg, var(--learner-watch-start), var(--learner-watch-end))',
        display: 'grid', placeItems: 'center',
      }}>
        <Box sx={{ width: 64, height: 64, borderRadius: '50%', border: '1px solid var(--learner-watch-ring)',
          boxShadow: '0 0 0 12px var(--learner-watch-ring-near), 0 0 0 24px var(--learner-watch-ring-far)' }} />
      </Paper>
      {chosen < lessons.length - 1 && <>
        <Button variant="contained" disableElevation disabled={!ready} onClick={() => choose(chosen + 1)}
          sx={{ mt: 2, mb: 0.5, minHeight: 48 }}
          aria-describedby={next}>לשיעור הבא</Button>
        <Typography id={next} variant="body2" color="text.secondary">{lessons[chosen + 1]}</Typography>
      </>}
    </Box>
  }

  // Visibility is CSS-controlled before hydration. Each responsive layout has
  // distinct ids; its hidden sibling is excluded from focus/ARIA by display:none.
  return <Box dir="rtl">
    <Typography component="h1" variant="h4" ref={lessonHeading} tabIndex={-1} sx={{ my: 0.75, scrollMarginBlockStart: 12 }}>
      {lessons[chosen]}
    </Typography>
    <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1.5, alignItems: 'center', mb: 1.5 }}>
      <Typography variant="body2" color="text.secondary">שיעור {chosen + 1} מתוך {lessons.length}</Typography>
      <Button ref={trigger} disabled={!ready} onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        sx={{ display: { xs: 'inline-flex', md: 'none' }, minHeight: 44 }}>שיעורים</Button>
    </Stack>
    <Box sx={{ display: { xs: 'grid', md: 'none' }, gap: 2 }}>
      {renderWatch('mobile')}
    </Box>
    <Box sx={{ display: { xs: 'none', md: 'grid' }, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr)', gap: 3 }}>
      {renderList('wide')}{renderWatch('wide')}
    </Box>
    <Drawer
      // Logical start, flipped by the existing RTL stylesheet/cache onto the physical right.
      anchor="left" open={open} onClose={() => closeDrawer()}
      ModalProps={{disableRestoreFocus: true}}
      slotProps={{
        paper: {role: 'dialog', 'aria-modal': true, 'aria-label': 'שיעורי הקורס', dir: 'rtl',
          sx: {width: 'min(330px, 92vw)', p: 2, boxSizing: 'border-box',
            overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 1}},
        transition: {onExited: () => {
          if (restoreTo.current === 'lesson') lessonHeading.current?.focus()
          else trigger.current?.focus()
        }},
      }}
    >
      <Stack direction="row" sx={{flex: '0 0 auto', alignItems: 'center', justifyContent: 'space-between', gap: 1}}>
        <Typography id={id + '-list-drawer'} component="h2" variant="h6">שיעורי הקורס</Typography>
        {/* eslint-disable-next-line jsx-a11y/no-autofocus -- Focus the close control only after the user opens the modal. */}
        <Button autoFocus onClick={() => closeDrawer()} sx={{minHeight: 44}}>סגירת שיעורים</Button>
      </Stack>
      <Box data-storyboard-drawer-scroll sx={{flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain'}}>
        {renderList('drawer')}
      </Box>
    </Drawer>
  </Box>
}
