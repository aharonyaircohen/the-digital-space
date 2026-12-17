'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { useHydrated } from './use-hydrated'
import Avatar from '@mui/material/Avatar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Divider from '@mui/material/Divider'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import NextLink from 'next/link'
import { accountNavLabel, accountPageHref } from './account-copy'
import { avatarInitials, displayName, isCurrentAccount, isCurrentCourse, isCurrentCoursesHome, learnerMobileNavTriggerId, moveFocusAfterBreakpointDismissal } from './learner-nav-identity'
import { LearnerThemeControl } from './learner-theme'
import { LogoutButton } from './session-actions'

// App Router navigation replaces the per-page SiteHeader, so these module values
// keep the "drawer was open" signal across the remount.
let openMobileNavRouteKey: string | null = null
let pendingMobileNavFocusRestore = false

function isDesktopViewport(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query.replace(/^@media( ?)/m, '')).matches
}

function CloseDrawerOnRouteChange({ open, onRouteChange }: { open: boolean; onRouteChange: (restoreFocus: boolean) => void }) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const routeKey = `${pathname}?${searchParams.toString()}`
  const previousRouteKey = useRef(routeKey)

  useEffect(() => {
    if (open) openMobileNavRouteKey = routeKey
    else if (openMobileNavRouteKey === routeKey) openMobileNavRouteKey = null
  }, [open, routeKey])

  useEffect(() => {
    const openedOn = openMobileNavRouteKey
    const routeChanged = previousRouteKey.current !== routeKey
    previousRouteKey.current = routeKey

    // A remounted header starts closed, but a drawer was open on the previous route.
    if (!open && openedOn !== null && openedOn !== routeKey) {
      openMobileNavRouteKey = null
      pendingMobileNavFocusRestore = false
      onRouteChange(true)
      return
    }

    if (!routeChanged) return
    if (open || openedOn !== null) {
      openMobileNavRouteKey = null
      pendingMobileNavFocusRestore = true
      onRouteChange(true)
    } else {
      onRouteChange(false)
    }
  }, [onRouteChange, open, routeKey])

  // An instance can unmount mid-navigation before its own focus effect runs.
  useEffect(() => {
    if (!pendingMobileNavFocusRestore) return
    pendingMobileNavFocusRestore = false
    onRouteChange(true)
  }, [onRouteChange])

  return null
}

export function MobileLearnerNav({ sampleAvailable, user, courses }: {
  sampleAvailable: boolean; user: { name?: string | null; email?: string | null }; courses: { id: number; title: string }[]
}) {
  const pathname = usePathname()
  const desktopQuery = useTheme().breakpoints.up('sm')
  const desktop = useMediaQuery(desktopQuery)
  const ready = useHydrated()
  const [open, setOpen] = useState(false)
  const [focusRequest, setFocusRequest] = useState(0)
  const wasOpen = useRef(false)
  const pendingFocus = useRef(false)
  const closeDrawerOnRouteChange = useCallback((restoreFocus: boolean) => {
    if (restoreFocus) {
      pendingFocus.current = true
      setFocusRequest(request => request + 1)
    }
    setOpen(false)
  }, [])
  // Close the user's open drawer when the external media query switches to desktop.
  useEffect(() => {
    if (!desktop || !isDesktopViewport(desktopQuery)) return
    const burger = document.getElementById(learnerMobileNavTriggerId)
    const drawer = document.getElementById('learner-mobile-nav')
    const active = document.activeElement
    if (open || active === burger || (drawer && active && drawer.contains(active))) moveFocusAfterBreakpointDismissal()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Reset persistent mobile state on viewport change.
    setOpen(false)
  }, [desktop, desktopQuery, open])

  // Return focus to the menu trigger after every dismissal (Escape, route change, close button, backdrop).
  useEffect(() => {
    if (open) {
      wasOpen.current = true
      return
    }
    if (!pendingFocus.current && !wasOpen.current) return
    // useMediaQuery can briefly read desktop while the route tree remounts; only the
    // real viewport decides whether focusing the mobile trigger is safe.
    if (isDesktopViewport(desktopQuery)) {
      if (desktop) {
        pendingFocus.current = false
        wasOpen.current = false
        pendingMobileNavFocusRestore = false
      }
      return
    }
    const trigger = document.getElementById(learnerMobileNavTriggerId)
    if (!trigger) return // Keep the request; readiness changes rerun this effect.
    trigger.focus()
    pendingFocus.current = false
    wasOpen.current = false
    pendingMobileNavFocusRestore = false
  }, [desktop, desktopQuery, focusRequest, open, ready])

  const name = displayName(user)
  const menuIcon = <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
  const triggerSx = { minHeight: 44, minWidth: 44, p: 0.75 }

  return <Box sx={{ display: { xs: 'block', sm: 'none' } }}>
    <Suspense fallback={null}>
      <CloseDrawerOnRouteChange open={open} onRouteChange={closeDrawerOnRouteChange} />
    </Suspense>
    {ready
      ? <Button id={learnerMobileNavTriggerId} variant="outlined" aria-label="תפריט ניווט" aria-haspopup="dialog" aria-expanded={open} aria-controls="learner-mobile-nav"
          onClick={() => setOpen(true)} sx={triggerSx}>{menuIcon}</Button>
      : <Button component={NextLink} href="/learn" variant="outlined" aria-label="תפריט ניווט" sx={triggerSx}>{menuIcon}</Button>}
    {/* B7: anchor="left" is logical start; the existing RTL theme already flips it to the physical right. Do not flip it a second time. */}
    <Drawer anchor="left" open={open && !desktop} onClose={() => setOpen(false)}
      ModalProps={{ disableRestoreFocus: desktop }} slotProps={{ paper: { id: 'learner-mobile-nav', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'learner-mobile-nav-name', dir: 'rtl',
        sx: { width: 'min(320px, 92vw)', p: 2, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 1.5 } } }}>
      <Stack direction="row" sx={{ flex: '0 0 auto', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <Avatar aria-hidden sx={{ width: 44, height: 44, bgcolor: 'primary.main', color: 'primary.contrastText', fontSize: 'var(--fs-lead)' }}>
            {avatarInitials(user)}
          </Avatar>
          <Stack sx={{ minWidth: 0 }}>
            <Typography id="learner-mobile-nav-name" component="h2" variant="subtitle1" sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{name || 'ניווט ראשי'}</Typography>
            {user.email && <Typography dir="ltr" variant="caption" color="text.secondary" sx={{ mt: 0.25 }}>{user.email}</Typography>}
          </Stack>
        </Stack>
        {/* eslint-disable-next-line jsx-a11y/no-autofocus -- Focus the close control only after the user opens the modal. */}
        <IconButton autoFocus aria-label="סגירת תפריט" onClick={() => setOpen(false)} sx={{ minWidth: 44, minHeight: 44, flexShrink: 0 }}>
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </IconButton>
      </Stack>
      {/* p: 1 (8px) plus block scroll padding/margin keep the 3px + 3px keyboard focus ring inside this clip,
          including when Tab scrolls a middle link flush against the scrollport. */}
      <Stack component="nav" aria-label="ניווט ראשי" sx={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain',
        scrollPaddingBlock: '8px', p: 1, gap: 0.25, alignItems: 'stretch', '& .MuiButton-root': { minHeight: 44, minWidth: 44, justifyContent: 'flex-start', textAlign: 'start', whiteSpace: 'normal', scrollMarginBlock: '8px' } }}>
        <Button component={NextLink} href="/learn" aria-current={isCurrentCoursesHome(pathname) ? 'page' : undefined}>הקורסים שלי</Button>
        {courses.map(course => <Button key={course.id} component={NextLink} href={`/learn/${course.id}`} aria-current={isCurrentCourse(pathname, course.id) ? 'page' : undefined}
          sx={{ paddingInlineStart: 2, color: 'var(--ink-muted)' }}>{course.title}</Button>)}
        {sampleAvailable && <Button component={NextLink} href="/learn/preview" aria-current={pathname === '/learn/preview' ? 'page' : undefined}>
          כניסה לדוגמת דממה חיה
        </Button>}
        <Button component={NextLink} href={accountPageHref} aria-current={isCurrentAccount(pathname) ? 'page' : undefined}>{accountNavLabel}</Button>
        <Button href="mailto:the.digital.reality.space@gmail.com">עזרה ויצירת קשר</Button>
      </Stack>
      <Stack sx={{ flex: '0 0 auto', mt: 'auto', gap: 0.5, '& .MuiButton-root': { minHeight: 44, minWidth: 44 } }}>
        <Divider sx={{ mb: 0.5 }} />
        <Box sx={{ display: 'flex', justifyContent: 'center' }}><LearnerThemeControl /></Box>
        <LogoutButton />
      </Stack>
    </Drawer>
  </Box>
}
