'use client'

import { useEffect, useState } from 'react'
import Avatar from '@mui/material/Avatar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Container from '@mui/material/Container'
import IconButton from '@mui/material/IconButton'
import Link from '@mui/material/Link'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import NextLink from 'next/link'
import { accountNavLabel, accountPageHref } from './account-copy'
import { avatarInitials, displayName, learnerBrandId, learnerDesktopCoursesId } from './learner-nav-identity'
import { LearnerThemeControl } from './learner-theme'
import { MobileLearnerNav } from './mobile-learner-nav'
import { logoutLearner } from '../../../auth/learner-logout'

const mark = '/courses/masa-banishima/mark.svg'

export type SiteHeaderUser = { name?: string | null; email?: string | null }
export type SiteHeaderCourse = { id: number; title: string }

export function SiteHeader({ signedIn = false, publicPreview = false, wide = false, courseLabel, sampleAvailable = false, user, courses = [] }: {
  signedIn?: boolean; publicPreview?: boolean; wide?: boolean; courseLabel?: string
  sampleAvailable?: boolean; user?: SiteHeaderUser; courses?: SiteHeaderCourse[]
}) {
  const [shrunk, setShrunk] = useState(false)
  const [menu, setMenu] = useState<null | HTMLElement>(null)
  useEffect(() => {
    const onScroll = () => setShrunk(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const brandHref = publicPreview ? '/' : '/learn'
  const name = user ? displayName(user) : ''
  async function logout() {
    await logoutLearner(path => fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store' }))
    window.location.replace('/login')
  }

  return <>
    <Link href="#learner-main" sx={{
      position: 'absolute', insetInlineStart: 12, top: -100, zIndex: 20, color: 'var(--ink)',
      '&:focus-visible': { top: 8, bgcolor: 'var(--paper)', p: 1, zIndex: 20 },
    }}>דילוג לתוכן</Link>
    <Box component="header" id="learner-top" tabIndex={-1} sx={{
      position: 'sticky', top: 0, zIndex: 8,
      minHeight: shrunk ? 'var(--header-h-shrunk)' : 'var(--header-h)',
      bgcolor: 'color-mix(in srgb, var(--night) 85%, transparent)',
      backdropFilter: 'blur(12px)',
      borderBottom: '1px solid var(--line)',
      boxShadow: shrunk ? 'var(--sh-header)' : 'none',
      transition: 'min-height var(--t-med) var(--ease), box-shadow var(--t-med) var(--ease)',
      '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
    }}>
      <Container maxWidth={wide ? 'lg' : 'md'} sx={{ minHeight: 'inherit' }}>
        <Stack direction="row" sx={{
          minHeight: 'inherit', gap: { xs: 0.5, sm: 1.25 }, justifyContent: 'space-between', alignItems: 'center',
          flexWrap: { xs: 'nowrap', sm: 'wrap' },
        }}>
          <Stack direction="row" sx={{ alignItems: 'center', gap: { xs: 0.5, sm: 1.25 }, minWidth: 0, flexShrink: 1 }}>
            <Link id={learnerBrandId} component={NextLink} href={brandHref} underline="none" sx={{
              minHeight: 44, minWidth: 0, flexShrink: 1, display: 'inline-flex', gap: { xs: 0.5, sm: 1 }, alignItems: 'center',
              fontSize: { xs: '0.9rem', sm: 'inherit' }, color: 'var(--on-night)',
              fontFamily: 'var(--font-heading)', fontWeight: 500, letterSpacing: '-0.015em',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              '&:focus-visible': { outline: '3px solid var(--focus)', outlineOffset: 2, borderRadius: 1 },
            }}>
              <Box component="img" src={mark} alt="" width={32} height={32} sx={{ display: 'block', flexShrink: 0 }} />
              המרחב הדיגיטלי
            </Link>
            {courseLabel && <Typography component="span" sx={{
              display: 'inline', color: 'var(--water)', fontWeight: 700,
              fontSize: 'var(--fs-eyebrow)', letterSpacing: '0.12em', lineHeight: 1.2, maxWidth: { xs: 48, sm: 220 },
              flexShrink: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}>{courseLabel}</Typography>}
          </Stack>
          <Stack direction="row" sx={{ gap: { xs: 0.5, sm: 0.75 }, alignItems: 'center', marginInlineStart: 'auto', flexShrink: 0 }}>
            <Link component={NextLink} href="/courses" underline="hover" sx={{minHeight: 44, px: 1, display: {xs: 'none', sm: 'flex'}, alignItems: 'center', color: 'var(--on-night)'}}>כל הקורסים</Link>
            <LearnerThemeControl />
            {signedIn && user && <>
              <MobileLearnerNav sampleAvailable={sampleAvailable} user={user} courses={courses} />
              <Stack component="nav" aria-label="ניווט ראשי" direction="row" sx={{
                display: { xs: 'none', sm: 'flex' }, gap: 0.5, alignItems: 'center',
              }}>
                <Link id={learnerDesktopCoursesId} component={NextLink} href="/learn" underline="hover" sx={{
                  minHeight: 44, px: 1, display: 'flex', alignItems: 'center', color: 'var(--on-night)',
                  '&:focus-visible': { outline: '3px solid var(--focus)', outlineOffset: 2, borderRadius: 1 },
                }}>הקורסים שלי</Link>
                <IconButton aria-label="תפריט חשבון" aria-haspopup="menu" aria-expanded={Boolean(menu)}
                  onClick={event => setMenu(event.currentTarget)}
                  sx={{ width: 44, height: 44, p: 0.25, color: 'var(--on-night)' }}>
                  <Avatar sx={{
                    width: 36, height: 36, bgcolor: 'var(--gold)', color: 'var(--on-gold)',
                    fontFamily: 'var(--font-heading)', fontSize: '1rem',
                  }}>{avatarInitials(user)}</Avatar>
                </IconButton>
                <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)}
                  anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
                  transformOrigin={{ vertical: 'top', horizontal: 'left' }}
                  slotProps={{ paper: { sx: { bgcolor: 'var(--paper)', color: 'var(--ink)', minWidth: 200, mt: 1 } } }}>
                  <MenuItem disabled sx={{ opacity: '1 !important', whiteSpace: 'normal', fontWeight: 700 }}>{name || 'חשבון'}</MenuItem>
                  <MenuItem component={NextLink} href="/learn" onClick={() => setMenu(null)}>הקורסים שלי</MenuItem>
                  <MenuItem component={NextLink} href={accountPageHref} onClick={() => setMenu(null)}>{accountNavLabel}</MenuItem>
                  <MenuItem onClick={() => { setMenu(null); void logout() }}>יציאה</MenuItem>
                </Menu>
              </Stack>
            </>}
            {!signedIn && <Button component={NextLink} href="/login?next=%2Flearn" sx={{
              minHeight: 44, color: 'var(--on-night)', borderColor: 'var(--line)',
            }}>כניסה ללימוד</Button>}
          </Stack>
        </Stack>
      </Container>
    </Box>
  </>
}
