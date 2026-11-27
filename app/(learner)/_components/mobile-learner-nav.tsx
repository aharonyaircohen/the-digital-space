'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Drawer from '@mui/material/Drawer'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import { LogoutButton } from './session-actions'

export function MobileLearnerNav({ sampleAvailable, courseHome, courseHomeCurrent = false }: { sampleAvailable: boolean; courseHome?: string; courseHomeCurrent?: boolean }) {
  const pathname = usePathname()
  const desktop = useMediaQuery(useTheme().breakpoints.up('sm'))
  const [ready, setReady] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => setReady(true), [])
  useEffect(() => { if (desktop) setOpen(false) }, [desktop])

  return <Box sx={{ display: { xs: 'block', sm: 'none' } }}>
    <Button variant="outlined" disabled={!ready} aria-busy={!ready} title={ready ? 'תפריט ניווט' : 'תפריט הניווט נטען'} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)} aria-label={courseHome ? 'ניווט הקורס' : 'תפריט ניווט'} sx={{ minHeight: 44, minWidth: 44, p: 0.75 }}>
      {ready ? <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg> : <CircularProgress size={20} aria-hidden="true" />}
    </Button>
    <Drawer anchor="left" open={open && !desktop} onClose={() => setOpen(false)}
      slotProps={{ paper: { role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'learner-site-nav-title', dir: 'rtl',
        sx: { width: 'min(320px, 92vw)', p: 2, boxSizing: 'border-box', display: 'flex', gap: 1.5 } } }}>
      <Stack direction="row" sx={{ flex: '0 0 auto', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Typography component="h2" id="learner-site-nav-title" variant="h6">{courseHome ? 'ניווט הקורס' : 'ניווט ראשי'}</Typography>
        <Button autoFocus onClick={() => setOpen(false)} sx={{ minHeight: 44 }}>סגירת תפריט</Button>
      </Stack>
      <Stack component="nav" aria-label={courseHome ? 'ניווט הקורס' : 'ניווט ראשי'} sx={{ minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain',
        gap: 0.5, alignItems: 'start', '& .MuiButton-root': { minHeight: 44, minWidth: 44 } }}>
        {courseHome && <Button href={courseHome} aria-current={courseHomeCurrent ? 'page' : undefined}>דף הקורס</Button>}
        <Button href="/learn" aria-current={pathname === '/learn' ? 'page' : undefined}>הקורסים שלי</Button>
        {sampleAvailable && <Button href="/learn/preview" aria-current={pathname === '/learn/preview' ? 'page' : undefined}>
          כניסה לדוגמת דממה חיה
        </Button>}
        <LogoutButton />
      </Stack>
    </Drawer>
  </Box>
}
