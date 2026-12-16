import {BrandLinks} from '../../../site/brand-footer'
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { safetyNotice } from './auth-notices'
import { LearnerLink } from './learner-link'

const mark = '/courses/masa-banishima/mark.svg'
const help = 'mailto:the.digital.reality.space@gmail.com'

export function SiteFooter({ wide = false }: { wide?: boolean } = {}) {
  return <Box component="footer" sx={{
    borderTop: '1px solid var(--line)', color: 'var(--on-night-muted)', pb: 2.5, pt: 1.5,
  }}>
    <Container maxWidth={wide ? 'lg' : 'md'}>
      <Stack spacing={1} sx={{ alignItems: { xs: 'start', sm: 'center' }, justifyContent: 'space-between' }}
        direction={{ xs: 'column', sm: 'row' }}>
        <LearnerLink href="/learn" color="inherit" underline="hover" sx={{
          display: 'inline-flex', alignItems: 'center', gap: 1, minHeight: 44,
          fontFamily: 'var(--font-heading)', fontWeight: 500, color: 'var(--on-night)',
        }}>
          <Box component="img" src={mark} alt="" width={28} height={28} sx={{ display: 'block' }} />
          המרחב הדיגיטלי
        </LearnerLink>
        <Link href={help} underline="hover" sx={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', color: 'var(--on-night-muted)' }}>
          עזרה ויצירת קשר
        </Link>
        <Typography variant="caption" sx={{ color: 'var(--on-night-muted)', fontFamily: 'var(--font-body)' }}>
          {safetyNotice}
        </Typography>
      </Stack>
      <BrandLinks/>
    </Container>
  </Box>
}
