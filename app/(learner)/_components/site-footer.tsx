import {InstallTrigger} from '../../../pwa/install-trigger'
import {BrandLinks} from '../../../site/brand-footer'
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import { LearnerLink } from './learner-link'

const mark = '/courses/masa-banishima/mark.svg'
const help = 'mailto:the.digital.reality.space@gmail.com'

export function SiteFooter() {
  return <Box component="footer" data-site-footer sx={{
    borderTop: '1px solid var(--line)', color: 'var(--on-night-muted)', py: 2.5,
  }}>
    <Container maxWidth="lg">
      <Stack data-site-footer-row spacing={{xs: 1.5, md: 3}} sx={{
        alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 1.5,
        '& > *': {flexShrink: 0},
        '& .brand-social': {paddingBlock: 0},
      }} direction={{xs: 'column', md: 'row'}}>
        <LearnerLink href="/" color="inherit" underline="hover" sx={{
          display: 'inline-flex', alignItems: 'center', gap: 1, minHeight: 44,
          fontFamily: 'var(--font-heading)', fontWeight: 500, color: 'var(--on-night)',
        }}>
          <Box component="img" src={mark} alt="" width={28} height={28} sx={{ display: 'block' }} />
          המרחב הדיגיטלי
        </LearnerLink>
        <Link href={help} underline="hover" sx={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', color: 'var(--on-night-muted)' }}>
          עזרה ויצירת קשר
        </Link>
        <LearnerLink href="/about" color="inherit" underline="hover" sx={{ minHeight: 44, minWidth: 44, justifyContent: 'center', display: 'inline-flex', alignItems: 'center' }}>אודות</LearnerLink>
        <InstallTrigger/>
        <BrandLinks/>
      </Stack>
    </Container>
  </Box>
}
