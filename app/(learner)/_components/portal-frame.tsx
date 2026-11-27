import type { ReactNode } from 'react'
import { headers } from 'next/headers'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Container from '@mui/material/Container'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { LogoutButton } from './session-actions'
import { LearnerThemeControl } from './learner-theme'
import { learnerPrivatePreviewEnabled } from './preview-config'
import { courseBrandForSyntheticFixture } from '../../../staging/course-brand-preset'
import { CourseSpaceMark } from './course-space-brand'
import { MobileLearnerNav } from './mobile-learner-nav'

export async function PortalFrame({ children, signedIn = false, wide = false, publicPreview = false, courseSpace }: {
  children: ReactNode; signedIn?: boolean; wide?: boolean; publicPreview?: boolean; courseSpace?: {home:string; title:string; section: 'home' | 'lesson'}
}) {
  const sampleAvailable = signedIn && learnerPrivatePreviewEnabled((await headers()).get('host'))
  return <>
    <Link href="#learner-main" sx={{
      position: 'absolute', insetInlineStart: 12, top: -100, zIndex: 10,
      '&:focus-visible': { top: 8, bgcolor: 'background.paper', p: 1 },
    }}>דילוג לתוכן</Link>
    <Box component="header" id="learner-top" tabIndex={-1} sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Container maxWidth={wide ? 'lg' : 'md'}>
        <Stack direction="row" sx={{ minHeight: 60, py: 0.75, gap: 1.25, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <Link href={courseSpace?.home ?? (publicPreview ? "/" : "/learn")} color="inherit" underline="hover" sx={{
            minHeight: 44, display: 'inline-flex', gap: 1.25, alignItems: 'center', maxWidth: '100%',
            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2, borderRadius: 1 },
          }}>
            {courseSpace ? <CourseSpaceMark brand={courseBrandForSyntheticFixture()} /> : <Box aria-hidden sx={{
              display: 'grid', placeItems: 'center', width: 32, height: 32, flexShrink: 0,
              borderRadius: '50%', bgcolor: 'primary.main', color: 'primary.contrastText',
            }}>
              <Box sx={{ width: 20, height: 11, border: '1px solid #b6d9bd', borderRadius: '50%', display: 'grid', placeItems: 'center' }}>
                <Box sx={{ width: 11, height: 5, border: '1px solid #e7f1e6', borderRadius: '50%' }} />
              </Box>
            </Box>}
            <Typography component="span" sx={{ fontWeight: 800, overflowWrap: 'anywhere' }}>{courseSpace?.title ?? 'המרחב הדיגיטלי'}</Typography>
          </Link>
          {publicPreview && <Button href="/login?next=%2Flearn" sx={{ minHeight: 44 }}>כניסה ללימוד</Button>}
          <Stack direction="row" sx={{ gap: 0.5, alignItems: 'center', marginInlineStart: 'auto' }}>
          <LearnerThemeControl />
          {signedIn && <>
            <MobileLearnerNav sampleAvailable={sampleAvailable && !courseSpace} courseHome={courseSpace?.home} courseHomeCurrent={courseSpace?.section === 'home'} />
            <Stack component="nav" aria-label={courseSpace ? 'ניווט הקורס' : 'ניווט ראשי'} direction="row" sx={{
              display: { xs: 'none', sm: 'flex' }, gap: 1, alignItems: 'center', '& button': { minHeight: 44 },
            }}>
              {courseSpace && <Link href={courseSpace.home} aria-current={courseSpace.section === 'home' ? 'page' : undefined} underline="hover" sx={{ minHeight: 44, px: 1, display: 'flex', alignItems: 'center' }}>דף הקורס</Link>}
              <Link href="/learn" underline="hover" sx={{ minHeight: 44, px: 1, display: 'flex', alignItems: 'center' }}>הקורסים שלי</Link>
              <LogoutButton iconOnly />
            </Stack>
          </>}
          </Stack>
        </Stack>
      </Container>
    </Box>
    <Container component="main" id="learner-main" tabIndex={-1} maxWidth={wide ? 'lg' : 'md'} sx={{ py: { xs: 2.25, sm: 4 } }}>
      {children}
    </Container>
    <Container component="footer" maxWidth={wide ? 'lg' : 'md'} sx={{ pb: 2.5 }}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1, borderTop: 1, borderColor: 'divider' }}>
        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{courseSpace?.title ?? 'המרחב הדיגיטלי'}</Typography>
      </Stack>
    </Container>
  </>
}

export function PageHeading({ eyebrow, title, subtitle }: { eyebrow?: string; title: string; subtitle?: string | null }) {
  return <Box component="header" sx={{ mb: 3 }}>
    {eyebrow && <Typography variant="subtitle2" color="primary" sx={{ mb: 0.5 }}>{eyebrow}</Typography>}
    <Typography component="h1" variant="h1" sx={{ fontSize: { xs: 30, sm: 42 } }}>{title}</Typography>
    {subtitle && <Typography color="text.secondary" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{subtitle}</Typography>}
  </Box>
}

export function BackTo({ href, children }: { href: string; children: string }) {
  return <Box component="nav" aria-label="חזרה" sx={{ mb: 1.5 }}>
    <Button href={href} variant="outlined" sx={{
      minHeight: 44, minWidth: 44, px: 1.5, gap: 0.75, maxWidth: '100%', bgcolor: 'background.paper',
      borderColor: 'divider', lineHeight: 1.35, textAlign: 'start', whiteSpace: 'normal',
    }}>
      <Box component="span" dir="ltr" aria-hidden="true" sx={{ fontSize: '1.15em', lineHeight: 1 }}>→</Box>
      {children}
    </Button>
  </Box>
}
