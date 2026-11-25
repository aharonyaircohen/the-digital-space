'use client'

import type { KeyboardEvent } from 'react'
import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import { LogoutButton } from './session-actions'

export function MobileLearnerNav() {
  function closeOnEscape(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'Escape' || !event.currentTarget.open) return
    event.preventDefault()
    event.currentTarget.open = false
    event.currentTarget.querySelector('summary')?.focus()
  }

  return <Box component="nav" aria-label="ניווט באזור הלימוד" sx={{ display: { xs: 'block', sm: 'none' } }}>
    {/* Native, uncontrolled details works before any JavaScript. Leave its early open state intact. */}
    <Box component="details" suppressHydrationWarning onKeyDown={closeOnEscape} sx={{ position: 'relative' }}>
      <Box component="summary" sx={{
        minHeight: 44, px: 1.25, display: 'list-item', alignContent: 'center', cursor: 'pointer',
        fontWeight: 700, borderRadius: 1.5, color: 'text.primary', whiteSpace: 'nowrap',
        '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
      }}>תפריט ניווט</Box>
      <Box component="ul" sx={{
        m: 0, p: 0.75, listStyle: 'none', position: 'absolute', insetInlineEnd: 0, zIndex: 3,
        minWidth: 176, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 2, boxShadow: 3,
        '& button': { minHeight: 44 },
      }}>
        <Box component="li"><Link href="/learn" underline="hover" sx={{ minHeight: 44, px: 1, display: 'flex', alignItems: 'center' }}>הקורסים שלי</Link></Box>
        <Box component="li"><LogoutButton /></Box>
      </Box>
    </Box>
  </Box>
}
