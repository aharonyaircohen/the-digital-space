import Box from '@mui/material/Box'
import {LearnerLink} from './learner-link'
import {loadSiteMenu} from '../../../site/data'
export async function SiteNav() {
  const menu = await loadSiteMenu('primary')
  if (!menu) return null
  return <Box component="nav" aria-label={menu.title} sx={{display: 'flex', flexWrap: 'wrap', gap: 2, mb: 3, borderBottom: '1px solid var(--line)'}}>
    {menu.links.map(({href, label}, i) => <LearnerLink key={i} href={href} sx={{
      color: 'var(--on-night)', minHeight: 44, display: 'inline-flex', alignItems: 'center',
      '&:focus-visible': {outline: '3px solid var(--focus)', outlineOffset: 2},
    }}>{label}</LearnerLink>)}
  </Box>
}
