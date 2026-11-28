'use client'

import { useEffect } from 'react'
import { captureException } from '@sentry/nextjs'
import { usePathname } from 'next/navigation'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'

export default function LearnerLoadError({error}: {error: Error}) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) captureException(error, {tags: {category: 'request'}})
  }, [error])
  const pathname = usePathname()

  return <Box component="main" dir="rtl" sx={{ maxWidth: 620, mx: 'auto', px: 2, py: 4 }}>
    <Typography component="h1" variant="h4">לא הצלחנו לטעון את אזור הלימוד</Typography>
    <Typography color="text.secondary" sx={{ mt: 1 }}>
      אפשר לנסות שוב. אם התקלה נמשכת, כדאי לחזור מאוחר יותר.
    </Typography>
    <Stack direction="row" sx={{ mt: 2, gap: 1, flexWrap: 'wrap' }}>
      <Button variant="contained" onClick={() => window.location.reload()} sx={{ minHeight: 44 }}>לנסות שוב</Button>
      {pathname !== '/learn' && <Button href="/learn" variant="outlined" sx={{ minHeight: 44 }}>
        לקורסים שלי
      </Button>}
    </Stack>
  </Box>
}
