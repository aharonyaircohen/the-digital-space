'use client'

import {BuildShaMeta} from './build-sha-meta'

import { useEffect } from 'react'
import { captureException } from '@sentry/nextjs'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import './tokens.css'
import { ThemeInitScript } from './_theme/theme-init-script'
import { LearnerTheme, LearnerThemeControl } from './(learner)/_components/learner-theme'

export default function GlobalError({error, reset}: {error: Error; reset: () => void}) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) captureException(error, {tags: {category: 'request'}})
  }, [error])

  return <html lang="he" dir="rtl" suppressHydrationWarning>
    <head>
      <BuildShaMeta />
      <ThemeInitScript />
    </head>
    <body>
      <LearnerTheme>
        <Box component="main" sx={{
          minHeight: '100svh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          px: 2,
          py: 4,
          bgcolor: 'var(--night)',
          color: 'var(--on-night)',
        }}>
          <Stack spacing={2.5} sx={{ width: '100%', maxWidth: 480, alignItems: 'flex-start' }}>
            <Typography component="h1" variant="h1">לא הצלחנו לטעון את הדף</Typography>
            <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Button type="button" variant="contained" onClick={reset} sx={{ minHeight: 44 }}>
                לנסות שוב
              </Button>
              <LearnerThemeControl />
            </Stack>
          </Stack>
        </Box>
      </LearnerTheme>
    </body>
  </html>
}
