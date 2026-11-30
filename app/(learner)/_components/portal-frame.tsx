import type { ReactNode } from 'react'
import { headers } from 'next/headers'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Container from '@mui/material/Container'
import Typography from '@mui/material/Typography'
import { learnerPrivatePreviewEnabled } from './preview-config'
import { loadLearnerNav } from './learner-data'
import { SiteFooter } from './site-footer'
import { SiteHeader } from './site-header'

export async function PortalFrame({ children, signedIn = false, wide = false, publicPreview = false, courseLabel, centered = false }: {
  children: ReactNode; signedIn?: boolean; wide?: boolean; publicPreview?: boolean; courseLabel?: string; centered?: boolean
}) {
  const sampleAvailable = signedIn && learnerPrivatePreviewEnabled((await headers()).get('host'))
  const nav = signedIn ? await loadLearnerNav() : null
  return <>
    <SiteHeader signedIn={signedIn} publicPreview={publicPreview} wide={wide} courseLabel={courseLabel}
      sampleAvailable={sampleAvailable} user={nav?.user} courses={nav?.courses} />
    <Container component="main" id="learner-main" tabIndex={-1} maxWidth={wide ? 'lg' : 'md'} sx={{
      py: { xs: 2.25, sm: 4 },
      ...(centered ? {
        minHeight: 'calc(100svh - var(--header-h) - 10rem)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      } : {}),
    }}>
      {children}
    </Container>
    <SiteFooter wide={wide} />
  </>
}

export function PageHeading({ eyebrow, title, subtitle }: { eyebrow?: string; title: string; subtitle?: string | null }) {
  return <Box component="header" sx={{ mb: 3 }}>
    {eyebrow && <Typography variant="subtitle2" sx={{ mb: 0.5, color: 'var(--water)', fontWeight: 700, letterSpacing: '0.12em', fontSize: 'var(--fs-eyebrow)' }}>{eyebrow}</Typography>}
    <Typography component="h1" variant="h1">{title}</Typography>
    {subtitle && <Typography sx={{ mt: 1, whiteSpace: 'pre-wrap', color: 'var(--on-night-muted)' }}>{subtitle}</Typography>}
  </Box>
}

export function BackTo({ href, children }: { href: string; children: string }) {
  return <Box component="nav" aria-label="חזרה" sx={{ mb: 1.5 }}>
    <Button href={href} variant="outlined" sx={{
      minHeight: 44, minWidth: 44, px: 1.5, gap: 0.75, maxWidth: '100%',
      lineHeight: 1.35, textAlign: 'start', whiteSpace: 'normal',
    }}>
      <Box component="span" dir="ltr" aria-hidden="true" sx={{ fontSize: '1.15em', lineHeight: 1 }}>→</Box>
      {children}
    </Button>
  </Box>
}
