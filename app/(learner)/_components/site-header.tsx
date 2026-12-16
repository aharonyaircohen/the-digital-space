'use client'

import {useState, type MouseEvent} from 'react'
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import IconButton from '@mui/material/IconButton'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Tooltip from '@mui/material/Tooltip'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import NextLink from 'next/link'
import {accountNavLabel, accountPageHref} from './account-copy'
import {learnerBrandId, learnerDesktopCoursesId, learnerMobileNavTriggerId} from './learner-nav-identity'
import {LearnerThemeControl} from './learner-theme'
import {logoutLearner} from '../../../auth/learner-logout'

export type SiteHeaderUser = {name?: string | null; email?: string | null}
export type SiteHeaderCourse = {id: number; title: string}
export type SiteHeaderLink = {href: string; label: string}

function HeaderIcon({kind}: {kind: 'user' | 'menu'}) {
  return <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    {kind === 'menu' ? <path d="M4 6h16M4 12h16M4 18h16"/> : <><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>}
  </svg>
}

/** Every public and learner frame uses this one fixed-width, single-row header. */
export function SiteHeader({signedIn = false, sampleAvailable = false, courses = [], links = []}: {
  signedIn?: boolean; publicPreview?: boolean; wide?: boolean; courseLabel?: string
  sampleAvailable?: boolean; user?: SiteHeaderUser; courses?: SiteHeaderCourse[]; links?: SiteHeaderLink[]
}) {
  const [navigation, setNavigation] = useState<HTMLElement | null>(null)
  const [account, setAccount] = useState<HTMLElement | null>(null)
  const primary = links.filter((link, index) => links.findIndex(other => other.href === link.href) === index)
  const accountLabel = signedIn ? 'תפריט חשבון' : 'כניסה למערכת'
  async function logout() {
    await logoutLearner(path => fetch(path, {method: 'POST', credentials: 'same-origin', cache: 'no-store'}))
    window.location.replace('/login')
  }
  return <>
    <Link href="#learner-main" sx={{position: 'absolute', top: -100, zIndex: 30, '&:focus-visible': {top: 8, bgcolor: 'var(--paper)', color: 'var(--ink)', p: 1}}}>דילוג לתוכן</Link>
    <Box component="header" id="learner-top" data-site-header tabIndex={-1} sx={{position: 'sticky', top: 0, zIndex: 8, bgcolor: 'var(--night)', color: 'var(--on-night)', borderBottom: '1px solid var(--line)'}}>
      <Container maxWidth="lg" data-site-header-container>
        <Stack direction="row" sx={{height: 76, flexWrap: 'nowrap', alignItems: 'center', gap: {xs: 0, md: 1.5}}}>
          <Link id={learnerBrandId} component={NextLink} href="/" underline="none" sx={{display: 'inline-flex', alignItems: 'center', gap: 1, minWidth: 0, minHeight: 44, flexShrink: 1, color: 'inherit', fontFamily: 'var(--font-heading)', fontSize: {xs: '1.1rem', sm: '1.5rem'}, fontWeight: 600, whiteSpace: 'nowrap'}}>
            <Box component="img" src="/courses/masa-banishima/mark.svg" alt="" width={32} height={32} sx={{flexShrink: 0}}/>
            <Box component="span" sx={{overflow: 'hidden', textOverflow: 'ellipsis'}}>המרחב הדיגיטלי</Box>
          </Link>
          <Stack component="nav" aria-label="ניווט ראשי" direction="row" sx={{display: {xs: 'none', md: 'flex'}, gap: 2, alignItems: 'center', marginInlineStart: 'auto'}}>
            {primary.map(link => <Link key={link.href} component={NextLink} href={link.href} color="inherit" sx={{minHeight: 44, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap'}}>{link.label}</Link>)}
            {signedIn && <Link id={learnerDesktopCoursesId} component={NextLink} href="/learn" color="inherit" sx={{minHeight: 44, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap'}}>הקורסים שלי</Link>}
          </Stack>
          <Stack direction="row" sx={{alignItems: 'center', marginInlineStart: {xs: 'auto', md: 0}, flexShrink: 0}}>
            <LearnerThemeControl/>
            <Tooltip title={accountLabel}><IconButton aria-label={accountLabel} component={signedIn ? 'button' : NextLink} href={signedIn ? undefined : '/login?next=%2Flearn'} onClick={signedIn ? (event: MouseEvent<HTMLElement>) => setAccount(account ? null : event.currentTarget) : undefined} aria-haspopup={signedIn ? 'menu' : undefined} aria-expanded={signedIn ? Boolean(account) : undefined} sx={{width: 44, height: 44, color: 'inherit'}}><HeaderIcon kind="user"/></IconButton></Tooltip>
            <Tooltip title="תפריט ניווט"><IconButton id={learnerMobileNavTriggerId} aria-label="תפריט ניווט" aria-haspopup="menu" aria-expanded={Boolean(navigation)} onClick={event => setNavigation(navigation ? null : event.currentTarget)} sx={{display: {xs: 'inline-flex', md: 'none'}, width: 44, height: 44, color: 'inherit'}}><HeaderIcon kind="menu"/></IconButton></Tooltip>
          </Stack>
        </Stack>
      </Container>
    </Box>
    <Menu anchorEl={navigation} open={Boolean(navigation)} onClose={() => setNavigation(null)} slotProps={{paper: {id: 'learner-mobile-nav', sx: {maxWidth: 'calc(100vw - 32px)'}}}}>
      {primary.map(link => <MenuItem key={link.href} component={NextLink} href={link.href} onClick={() => setNavigation(null)}>{link.label}</MenuItem>)}
      {signedIn && <MenuItem component={NextLink} href="/learn" onClick={() => setNavigation(null)}>הקורסים שלי</MenuItem>}
      {signedIn && courses.map(course => <MenuItem key={course.id} component={NextLink} href={`/learn/${course.id}`} onClick={() => setNavigation(null)}>{course.title}</MenuItem>)}
      {sampleAvailable && <MenuItem component={NextLink} href="/learn/preview" onClick={() => setNavigation(null)}>כניסה לדוגמת דממה חיה</MenuItem>}
      {signedIn && <MenuItem component={NextLink} href={accountPageHref} onClick={() => setNavigation(null)}>{accountNavLabel}</MenuItem>}
    </Menu>
    <Menu anchorEl={account} open={Boolean(account)} onClose={() => setAccount(null)}>
      <MenuItem component={NextLink} href="/learn" onClick={() => setAccount(null)}>הקורסים שלי</MenuItem>
      <MenuItem component={NextLink} href={accountPageHref} onClick={() => setAccount(null)}>{accountNavLabel}</MenuItem>
      <MenuItem onClick={() => {setAccount(null); void logout()}}>יציאה</MenuItem>
    </Menu>
  </>
}
