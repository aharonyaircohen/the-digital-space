'use client'

import { useEffect } from 'react'
import { captureException } from '@sentry/nextjs'
import { usePathname } from 'next/navigation'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Container from '@mui/material/Container'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import NextLink from 'next/link'
import { SiteFooter } from '../_components/site-footer'
import { SiteHeader } from '../_components/site-header'

export default function LearnerLoadError({error}: {error: Error}) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) captureException(error, {tags: {category: 'request'}})
  }, [error])
  const pathname = usePathname()

  return <>
    <SiteHeader />
    <Container component="main" id="learner-main" tabIndex={-1} maxWidth="md" sx={{ py: { xs: 2.25, sm: 4 } }}>
      <Box dir="rtl" sx={{ maxWidth: 620 }}>
        <Typography component="h1" variant="h1">לא הצלחנו לטעון את אזור הלימוד</Typography>
        <Typography sx={{ mt: 1, color: 'var(--on-night-muted)' }}>
          אפשר לנסות שוב. אם התקלה נמשכת, כדאי לחזור מאוחר יותר.
        </Typography>
        <Stack direction="row" sx={{ mt: 2, gap: 1, flexWrap: 'wrap' }}>
          <Button variant="contained" onClick={() => window.location.reload()} sx={{ minHeight: 44 }}>לנסות שוב</Button>
          {pathname !== '/learn' && <Button component={NextLink} href="/learn" variant="outlined" sx={{ minHeight: 44 }}>
            לקורסים שלי
          </Button>}
        </Stack>
      </Box>
    </Container>
    <SiteFooter />
  </>
}
