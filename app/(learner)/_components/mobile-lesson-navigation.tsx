'use client'

import type { Ref } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'

/** Presentation only; VideoCourse owns selection, hydration and modal focus. */
export function MobileLessonNavigation({ triggerRef, open, ready, onOpen, position, total }: {
  triggerRef: Ref<HTMLButtonElement>
  open: boolean
  ready: boolean
  onOpen: () => void
  position: number
  total: number
}) {
  return <Box data-mobile-lesson-navigation sx={{
    display: { xs: 'flex', md: 'none' }, alignItems: 'center', justifyContent: 'space-between',
    gap: 'var(--s-3)', minWidth: 0, p: 'var(--s-2)',
    bgcolor: 'var(--night-2)', border: '1px solid var(--line)', borderRadius: 'var(--r-md)',
  }}>
    <Button ref={triggerRef} aria-haspopup="dialog" aria-expanded={open} disabled={!ready}
      variant="outlined" onClick={onOpen} sx={{
        minHeight: 44, minWidth: 44, gap: 1, px: 2, flexShrink: 0,
        color: 'var(--on-night)', borderColor: 'var(--line)', bgcolor: 'var(--night-3)',
        '&:hover': { bgcolor: 'var(--night-2)', borderColor: 'var(--on-night-muted)' },
        '&.Mui-focusVisible': { outline: '3px solid var(--focus-on-shell)', outlineOffset: 2 },
      }}>
      <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
      </svg>
      שיעורים
    </Button>
    <Typography variant="body2" sx={{ color: 'var(--on-night-muted)', textAlign: 'end', overflowWrap: 'anywhere', px: 1 }}>
      שיעור {position} מתוך {total}
    </Typography>
  </Box>
}
