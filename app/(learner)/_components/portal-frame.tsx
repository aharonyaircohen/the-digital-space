import type { ReactNode } from 'react'
import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import Container from '@mui/material/Container'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { LogoutButton } from './session-actions'

export function PortalFrame({ children, signedIn = false }: { children: ReactNode; signedIn?: boolean }) {
  return <>
    <Link href="#learner-main" sx={{
      position: 'absolute', insetInlineStart: 12, top: -100, zIndex: 10,
      '&:focus-visible': { top: 8, bgcolor: 'background.paper', p: 1 },
    }}>דילוג לתוכן</Link>
    <Box component="header" sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
      <Container maxWidth="md">
        <Stack direction="row" sx={{ py: 2, gap: 1.5, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
          <Stack direction="row" sx={{ gap: 1.25, alignItems: 'center' }}>
            <Box aria-hidden sx={{
              display: 'grid', placeItems: 'center', width: 40, height: 40,
              borderRadius: 2, bgcolor: 'primary.main', color: 'primary.contrastText', fontSize: 21, fontWeight: 800,
            }}>מ</Box>
            <Typography component="span" sx={{ fontWeight: 800 }}>המרחב הדיגיטלי</Typography>
          </Stack>
          <Stack direction="row" sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            <Chip label="סביבת פיילוט" size="small" variant="outlined" />
            {signedIn && <LogoutButton />}
          </Stack>
        </Stack>
      </Container>
    </Box>
    <Container component="main" id="learner-main" maxWidth="md" sx={{ py: { xs: 3, sm: 5 } }}>
      {children}
    </Container>
  </>
}

export function PageHeading({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle?: string | null }) {
  return <Box component="header" sx={{ mb: 3 }}>
    <Typography variant="subtitle2" color="primary" sx={{ mb: 0.5 }}>{eyebrow}</Typography>
    <Typography component="h1" variant="h1" sx={{ fontSize: { xs: 30, sm: 42 } }}>{title}</Typography>
    {subtitle && <Typography color="text.secondary" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{subtitle}</Typography>}
  </Box>
}
