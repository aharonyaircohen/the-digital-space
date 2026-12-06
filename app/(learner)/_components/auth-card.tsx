import type { ReactNode } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { authCopy, coursePageHref, helpEmail, helpMailto, noAccessView } from './auth-notices'
import { LearnerLink } from './learner-link'

const mark = '/courses/masa-banishima/mark.svg'

/** MUI's Card is a paper surface by default; these auth surfaces use the shared shell tokens. */
export const nightSurface = {
  bgcolor: 'var(--night-2)',
  backgroundImage: 'none',
  color: 'var(--on-night)',
  borderColor: 'var(--line)',
  borderRadius: 'var(--r-md)',
  '--mui-palette-text-primary': 'var(--on-night)',
  '--mui-palette-text-secondary': 'var(--on-night-muted)',
  '--mui-palette-divider': 'var(--line)',
  // Night/shell controls follow the active scheme's readable focus ring (gold on dark, terra on light).
  '--focus': 'var(--focus-on-shell)',
  '--tds-focus-ring': 'var(--focus-on-shell)',
  '& .MuiTypography-colorTextSecondary': { color: 'var(--on-night-muted)' },
  '& .MuiLink-root': { color: 'var(--link-accent)' },
  '& .MuiButton-root:not(.MuiButton-contained)': { color: 'var(--on-night)' },
  '& .MuiButton-outlined': { borderColor: 'var(--line)', color: 'var(--on-night)' },
} as const

export function AuthNotice({ children, showHelp = true, isDenied }: { children: ReactNode; showHelp?: boolean; isDenied?: boolean }) {
  return <Box role="status" sx={{
    p: 1.75, bgcolor: 'var(--night-3)', color: 'var(--on-night)',
    border: '1px solid var(--line)', borderInlineStart: '3px solid var(--accent-text)',
    borderRadius: 'var(--r-sm)',
  }}>
    <Stack spacing={1}>
      <Typography component="p" sx={{ m: 0, lineHeight: 1.55 }}>{children}</Typography>
      {showHelp && !isDenied && <AuthHelpLine />}
    </Stack>
  </Box>
}

export function AuthHelpLine() {
  return <Typography component="p" sx={{ m: 0, color: 'var(--on-night-muted)', fontSize: 'var(--fs-small)' }}>
    {authCopy.helpLabel}{' '}
    <Link href={helpMailto} dir="ltr" underline="hover" sx={{
      display: 'inline-flex', alignItems: 'center', minHeight: 44, color: 'var(--link-accent)',
    }}>{helpEmail}</Link>
  </Typography>
}

export function AuthBackToCourse() {
  return <Box component="nav" aria-label="חזרה">
    <LearnerLink href={coursePageHref} underline="hover" sx={{
      display: 'inline-flex', alignItems: 'center', minHeight: 44,
      color: 'var(--on-night)', fontSize: 'var(--fs-small)',
    }}>{authCopy.backToCourse}</LearnerLink>
  </Box>
}

export function ContactButton() {
  return <Button component="a" href={helpMailto} variant="outlined" sx={{ minHeight: 44, mt: 1 }}>
    כתבו לנו
  </Button>
}

export function AuthCard({ title, subtitle, notice, secondaryNotice, children, isDenied }: {
  title: string; subtitle?: string | null; notice?: string | null; secondaryNotice?: string | null; children: ReactNode; isDenied?: boolean
}) {
  return <Card component="section" aria-labelledby="auth-card-title" variant="outlined" sx={{
    ...nightSurface, width: '100%', maxWidth: 480,
  }}>
    <CardContent sx={{ p: { xs: 2.5, sm: 4 }, '&:last-child': { pb: { xs: 2.5, sm: 4 } } }}>
      <Stack spacing={2}>
        <Box component="header">
          <Typography id="auth-card-title" component="h1" variant="h1" sx={{
            fontFamily: 'var(--font-heading)', color: 'var(--on-night)',
          }}>{title}</Typography>
          {subtitle && <Typography sx={{ mt: 1, color: 'var(--on-night-muted)' }}>{subtitle}</Typography>}
        </Box>
        {notice && <AuthNotice showHelp={!secondaryNotice} isDenied={isDenied}>{notice}</AuthNotice>}
        {secondaryNotice && <AuthNotice>{secondaryNotice}</AuthNotice>}
        {children}
        {!notice && !secondaryNotice && <AuthHelpLine />}
        {isDenied && <ContactButton />}
        <AuthBackToCourse />
      </Stack>
    </CardContent>
  </Card>
}

export function AccessNoticeCard({ children }: { children: ReactNode }) {
  const view = noAccessView()
  return <Card component="section" aria-labelledby="access-notice-title" variant="outlined" sx={{
    ...nightSurface, maxWidth: 600, mb: 2,
  }}>
    <CardContent sx={{ p: { xs: 2.25, sm: 3 }, '&:last-child': { pb: { xs: 2.25, sm: 3 } } }}>
      <Stack spacing={1.5}>
        <Box component="img" src={mark} alt="" width={48} height={48} sx={{ display: 'block' }} />
        <Typography id="access-notice-title" component="h2" variant="h2" sx={{
          fontFamily: 'var(--font-heading)', color: 'var(--on-night)',
        }}>{view.title}</Typography>
        <AuthNotice>{view.body}</AuthNotice>
        {children}
        <AuthBackToCourse />
      </Stack>
    </CardContent>
  </Card>
}
