'use client'

import {publicLinkProps} from '../../../site/link-policy'
import {useEffect, useRef, useState, type MouseEvent} from 'react'
import {usePathname, useSearchParams} from 'next/navigation'
import Avatar from '@mui/material/Avatar'
import Drawer from '@mui/material/Drawer'
import Divider from '@mui/material/Divider'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import useMediaQuery from '@mui/material/useMediaQuery'
import {useTheme} from '@mui/material/styles'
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
import {avatarInitials, displayName, learnerBrandId, learnerDesktopCoursesId, learnerMobileNavTriggerId, moveFocusAfterBreakpointDismissal} from './learner-nav-identity'
import {LearnerThemeControl, ThemeModeSelect} from './learner-theme'
import {logoutLearner} from '../../../auth/learner-logout'
import {learningArea} from '../../../site/learning-area'
import {primaryMenuLinks} from '../../../site/navigation'

export type SiteHeaderUser = {name?: string | null; email?: string | null}
export type SiteHeaderCourse = {id: number; title: string}
export type SiteHeaderLink = {href: string; label: string}

function HeaderIcon({kind}: {kind: 'user' | 'menu'}) {
  return <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    {kind === 'menu' ? <path d="M4 6h16M4 12h16M4 18h16"/> : <><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>}
  </svg>
}

/** Every public and learner frame uses this one fixed-width, single-row header. */
export function SiteHeader({signedIn = false, sampleAvailable = false, user = {}, courses = [], links = []}: {
  signedIn?: boolean; publicPreview?: boolean; wide?: boolean; courseLabel?: string
  sampleAvailable?: boolean; user?: SiteHeaderUser; courses?: SiteHeaderCourse[]; links?: SiteHeaderLink[]
}) {
  const [navigation, setNavigation] = useState(false)
  const pathname = usePathname()
  const locationKey = pathname + '?' + useSearchParams().toString()
  const desktop = useMediaQuery(useTheme().breakpoints.up('md'))
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const previousPath = useRef(locationKey)
  useEffect(() => {
    if (desktop && navigation) {
      moveFocusAfterBreakpointDismissal()
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Dismiss mobile modal at the shared header breakpoint.
      setNavigation(false)
    }
  }, [desktop, navigation])
  useEffect(() => {
    if (previousPath.current !== locationKey) {
      previousPath.current = locationKey
      setNavigation(false)
    }
  }, [locationKey])
  const isCurrent = (href: string) => pathname === href || (href !== '/' && href !== '/learn' && pathname.startsWith(href + '/'))
  const drawerRow = {minHeight: 48, px: 1.5, py: 1, justifyContent: 'flex-start', textAlign: 'start', color: 'var(--ink)', fontSize: 'var(--fs-body)', fontWeight: 500, borderRadius: 'var(--r-md)', whiteSpace: 'normal', scrollMarginBlock: '8px', '&[aria-current="page"]': {bgcolor: 'var(--learner-lesson-selected-fallback)', fontWeight: 700, boxShadow: 'inset -3px 0 var(--green)'}, '&:hover': {bgcolor: 'var(--learner-lesson-selected-hover-fallback)'}} as const
  const desktopLink = {minHeight: 44, px: 1.25, display: 'flex', alignItems: 'center', whiteSpace: 'nowrap', position: 'relative', borderRadius: 'var(--r-sm)', textDecoration: 'none', transition: 'background-color .2s', '&:hover': {textDecoration: 'none', bgcolor: 'var(--night-2)'}, '&[aria-current="page"]': {color: 'var(--accent-text)', fontWeight: 700}, '&[aria-current="page"]::after': {content: '""', position: 'absolute', insetInline: '12px', bottom: 3, height: 3, borderRadius: 'var(--r-sm)', bgcolor: 'currentColor'}} as const
  const [account, setAccount] = useState<HTMLElement | null>(null)
  // Keep the published menu order while covering the shared navigation on older CMS menus and 404s.
  const allLinks = [...links, ...primaryMenuLinks]
  const primary = allLinks.filter((link, index) => allLinks.findIndex(other => other.href === link.href) === index)
  const activePrimary = primary.filter(link => isCurrent(link.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href
  const accountLabel = signedIn ? 'תפריט חשבון' : 'כניסה למערכת'
  async function logout() {
    await logoutLearner(path => fetch(path, {method: 'POST', credentials: 'same-origin', cache: 'no-store'}))
    window.location.replace('/login')
  }
  return <>
    <Link href="#learner-main" sx={{position: 'absolute', top: -100, zIndex: 30, '&:focus-visible': {top: 8, bgcolor: 'var(--paper)', color: 'var(--ink)', p: 1}}}>דילוג לתוכן</Link>
    <Box component="header" id="learner-top" data-site-header tabIndex={-1} sx={{position: 'sticky', top: 0, zIndex: 8, bgcolor: 'var(--night)', color: 'var(--on-night)', borderBottom: '1px solid var(--line)'}}>
      <Container maxWidth="lg" data-site-header-container>
        <Stack direction="row" sx={{height: 'calc(var(--site-header-height) - 1px)', flexWrap: 'nowrap', alignItems: 'center', gap: {xs: 0, md: 1.5}}}>
          <Link id={learnerBrandId} component={NextLink} href="/" underline="none" sx={{display: 'inline-flex', alignItems: 'center', gap: 1, minWidth: 0, minHeight: 44, flexShrink: 1, color: 'inherit', fontFamily: 'var(--font-heading)', fontSize: {xs: '1.1rem', sm: '1.5rem'}, fontWeight: 600, whiteSpace: 'nowrap'}}>
            <Box component="img" src="/courses/masa-banishima/mark.svg" alt="" width={32} height={32} sx={{flexShrink: 0}}/>
            <Box component="span" sx={{overflow: 'hidden', textOverflow: 'ellipsis'}}>המרחב הדיגיטלי</Box>
          </Link>
          <Stack component="nav" aria-label="ניווט ראשי" direction="row" sx={{display: {xs: 'none', md: 'flex'}, gap: .5, alignItems: 'center', marginInlineStart: 'auto'}}>
            {primary.map(link => <Link key={link.href} component={NextLink} href={link.href} {...publicLinkProps(link.href)} aria-current={activePrimary === link.href ? 'page' : undefined} color="inherit" underline="none" sx={desktopLink}>{link.label}</Link>)}
            {signedIn && <Link id={learnerDesktopCoursesId} component={NextLink} href={learningArea.href} {...publicLinkProps(learningArea.href)} aria-current={isCurrent('/learn') ? 'page' : undefined} color="inherit" underline="none" sx={desktopLink}>{learningArea.label}</Link>}
          </Stack>
          <Stack direction="row" sx={{alignItems: 'center', marginInlineStart: {xs: 'auto', md: 0}, flexShrink: 0}}>
            <Box sx={{display: {xs: 'none', md: 'flex'}}}><LearnerThemeControl/></Box>
            <Tooltip title={accountLabel}><IconButton aria-label={accountLabel} component={signedIn ? 'button' : NextLink} href={signedIn ? undefined : '/login?next=%2Flearn'} onClick={signedIn ? (event: MouseEvent<HTMLElement>) => setAccount(account ? null : event.currentTarget) : undefined} aria-haspopup={signedIn ? 'menu' : undefined} aria-expanded={signedIn ? Boolean(account) : undefined} sx={{display: {xs: 'none', md: 'inline-flex'}, width: 44, height: 44, color: 'inherit'}}><HeaderIcon kind="user"/></IconButton></Tooltip>
            <Tooltip title="תפריט ניווט"><IconButton id={learnerMobileNavTriggerId} aria-label="תפריט ניווט" aria-haspopup="dialog" aria-controls="learner-mobile-nav" aria-expanded={navigation} onClick={() => setNavigation(true)} sx={{display: {xs: 'inline-flex', md: 'none'}, width: 44, height: 44, color: 'inherit'}}><HeaderIcon kind="menu"/></IconButton></Tooltip>
          </Stack>
        </Stack>
      </Container>
    </Box>
    {/* The RTL theme flips anchor left to the physical right, matching the existing learner drawer. */}
    <Drawer anchor="left" open={navigation && !desktop} onClose={() => setNavigation(false)}
      transitionDuration={reduceMotion ? 0 : 250} ModalProps={{disableRestoreFocus: desktop}}
      slotProps={{backdrop: {sx: {backgroundColor: 'color-mix(in srgb, var(--marketing-hero-mask) 50%, transparent)'}}, paper: {
        id: 'learner-mobile-nav', role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'site-drawer-title', dir: 'rtl',
        sx: {width: 'min(86vw, 360px)', height: '100dvh', maxHeight: '100%', boxSizing: 'border-box', p: 2, borderRadius: 0, borderInlineEnd: '1px solid var(--line-paper)', boxShadow: 'var(--sh-card)', gap: 2},
      }}}>
      <Stack direction="row" sx={{alignItems: 'center', justifyContent: 'space-between', flexShrink: 0, gap: 1}}>
        <Typography id="site-drawer-title" component="h2" sx={{fontFamily: 'var(--font-heading)', fontSize: 'var(--fs-h3)', fontWeight: 600}}>המרחב הדיגיטלי</Typography>
        {/* eslint-disable-next-line jsx-a11y/no-autofocus -- Initial focus belongs on the close action inside this newly opened modal. */}
        <IconButton autoFocus aria-label="סגירת תפריט" onClick={() => setNavigation(false)} sx={{width: 44, height: 44, flexShrink: 0, '&:focus:not(:focus-visible)': {outline: 'none', boxShadow: 'none'}, '&:focus-visible': {outline: '3px solid var(--focus)', outlineOffset: '3px'}}}>
          <svg aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </IconButton>
      </Stack>
      <Box data-drawer-scroll sx={{flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', p: 1, scrollPaddingBlock: '8px'}}>
        {signedIn ? <Stack data-drawer-profile direction="row" sx={{alignItems: 'center', gap: 1.5, p: 1.5, mb: 2, border: '1px solid var(--line-paper)', borderRadius: 'var(--r-md)'}}>
          <Avatar aria-hidden sx={{width: 44, height: 44, flexShrink: 0, bgcolor: 'var(--gold)', color: 'var(--on-gold)'}}>{avatarInitials(user)}</Avatar>
          <Box sx={{minWidth: 0}}>
            <Typography sx={{fontWeight: 700, overflowWrap: 'anywhere'}}>{displayName(user) || accountNavLabel}</Typography>
            {user.email?.trim() && <Typography component="div" dir="ltr" sx={{fontSize: 'var(--fs-small)', color: 'var(--ink-muted)', overflowWrap: 'anywhere', textAlign: 'start'}}>{user.email.trim()}</Typography>}
          </Box>
        </Stack> : <Stack data-drawer-auth sx={{gap: 1, mb: 2}}>
          <Button component={NextLink} href="/login?next=%2Flearn" variant="outlined" onClick={() => setNavigation(false)} sx={{minHeight: 48}}>כניסה למערכת</Button>
          <Button component={NextLink} href="/courses/masa-banishima" variant="contained" onClick={() => setNavigation(false)} sx={{minHeight: 48, whiteSpace: 'normal'}}>לפרטים ולהרשמה</Button>
        </Stack>}
        <Stack component="nav" aria-label="ניווט ראשי" sx={{gap: .5}}>
          {primary.map(link => <Button key={link.href} component={NextLink} href={link.href} {...publicLinkProps(link.href)} aria-current={activePrimary === link.href ? 'page' : undefined} onClick={() => setNavigation(false)} sx={drawerRow}>{link.label}</Button>)}
        </Stack>
        {(signedIn || sampleAvailable) && <>
          <Divider data-drawer-learner-divider sx={{my: 2}}/>
          <Stack component="nav" aria-label="הקורסים שלי" sx={{gap: 0.5}}>
            {signedIn && <Button component={NextLink} href={learningArea.href} {...publicLinkProps(learningArea.href)} aria-current={pathname === '/learn' ? 'page' : undefined} onClick={() => setNavigation(false)} sx={drawerRow}>{learningArea.label}</Button>}
            {signedIn && courses.map(course => <Button key={course.id} component={NextLink} href={`/learn/${course.id}`} aria-current={isCurrent(`/learn/${course.id}`) ? 'page' : undefined} onClick={() => setNavigation(false)} sx={{...drawerRow, paddingInlineStart: 3, fontSize: 'var(--fs-control)'}}>{course.title}</Button>)}
            {sampleAvailable && <Button component={NextLink} href="/learn/preview" aria-current={pathname === '/learn/preview' ? 'page' : undefined} onClick={() => setNavigation(false)} sx={drawerRow}>כניסה לדוגמת דממה חיה</Button>}
          </Stack>
        </>}
        {signedIn && <Stack component="nav" aria-label={accountNavLabel} sx={{mt: 2, pt: 2, borderTop: '1px solid var(--line-paper)', gap: .5}}>
          <Button component={NextLink} href={accountPageHref} {...publicLinkProps(accountPageHref)} aria-current={isCurrent(accountPageHref) ? 'page' : undefined} onClick={() => setNavigation(false)} sx={drawerRow}>{accountNavLabel}</Button>
          <Button onClick={() => {setNavigation(false); void logout()}} sx={drawerRow}>יציאה</Button>
        </Stack>}
        <Stack component="section" aria-labelledby="site-drawer-theme-title" sx={{mt: 2, pt: 2, pb: 1, gap: 1.5, borderTop: '1px solid var(--line-paper)', alignItems: 'flex-start'}}>
          <Typography id="site-drawer-theme-title" component="h3" sx={{fontSize: 'var(--fs-small)', fontWeight: 700, color: 'var(--ink-muted)'}}>ערכת צבעים</Typography>
          <ThemeModeSelect testIdPrefix="drawer"/>
        </Stack>
      </Box>
    </Drawer>
    <Menu anchorEl={account} open={Boolean(account)} onClose={() => setAccount(null)}>
      <MenuItem component={NextLink} href={learningArea.href} {...publicLinkProps(learningArea.href)} onClick={() => setAccount(null)}>{learningArea.label}</MenuItem>
      <MenuItem component={NextLink} href={accountPageHref} {...publicLinkProps(accountPageHref)} onClick={() => setAccount(null)}>{accountNavLabel}</MenuItem>
      <MenuItem onClick={() => {setAccount(null); void logout()}}>יציאה</MenuItem>
    </Menu>
  </>
}
