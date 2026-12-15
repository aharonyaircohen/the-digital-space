import Box from '@mui/material/Box'
import { LearnerLink } from './learner-link'

export const siteLinks = [
  { href: '/courses/masa-banishima', label: 'נשימה' },
  { href: '/water', label: 'מים' },
  { href: '/systems', label: 'מערכות' },
] as const

export function SiteNav() {
  return <Box component="nav" aria-label="ניווט ראשי" sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, mb: 3, borderBottom: '1px solid var(--line)' }}>
    {siteLinks.map(({ href, label }) => <LearnerLink key={href} href={href} sx={{
      color: 'var(--on-night)', minHeight: 44, display: 'inline-flex', alignItems: 'center',
      '&:focus-visible': { outline: '3px solid var(--focus)', outlineOffset: 2 },
    }}>{label}</LearnerLink>)}
  </Box>
}
