import {type Viewer} from '../../../content/visibility'
import type { ReactNode } from 'react'
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Typography from '@mui/material/Typography'

export { BackTo } from './back-to'

export function PortalFrame({ children, wide = false, variant, centered = false }: {
  children: ReactNode; variant?: 'system-detail' | 'lesson-workspace'; signedIn?: boolean; wide?: boolean; publicPreview?: boolean; courseLabel?: string; centered?: boolean; visibilityViewer?: Viewer
}) {
  return <>
    <Container component="main" id="learner-main" tabIndex={-1} data-lesson-workspace={variant === 'lesson-workspace' ? '' : undefined} maxWidth={wide || variant === 'system-detail' ? 'lg' : 'md'} sx={{
      py: { xs: 2.25, sm: 4 },
      ...(variant === 'lesson-workspace' ? {
        '@media (min-width: 1024px)': {
          '&:has([data-lesson-player])': {
            flex: '1 1 0', minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden',
            '& > h1': {flexShrink: 0},
            '& > [data-course-extras]': {display: 'block', flexShrink: 1, minHeight: 0, maxHeight: '25%', overflowY: 'auto'},
            '& [data-lesson-player]': {
              flex: '1 1 0', minHeight: 0, alignItems: 'stretch',
              gridTemplateRows: 'auto minmax(0, 1fr)',
              '&:not(:has([data-continue-lesson]))': {gridTemplateRows: 'minmax(0, 1fr)'},
            },
            '& [data-lesson-pane], & [data-lesson-sidebar]': {
              minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain',
              scrollbarGutter: 'stable', scrollPaddingBlock: 'var(--s-2)', p: 'var(--s-1)',
            },
          },
        },
      } : {}),
      ...(centered ? {
        minHeight: 'calc(100svh - var(--header-h) - 10rem)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      } : {}),
    }}>
      {children}
    </Container>
  </>
}

export function PageHeading({ eyebrow, title, subtitle }: { eyebrow?: string; title: string; subtitle?: string | null }) {
  return <Box component="header" sx={{ mb: 3 }}>
    {eyebrow && <Typography variant="subtitle2" sx={{ mb: 0.5, color: 'var(--water)', fontWeight: 700, letterSpacing: '0.12em', fontSize: 'var(--fs-eyebrow)' }}>{eyebrow}</Typography>}
    <Typography component="h1" tabIndex={-1} variant="h1">{title}</Typography>
    {subtitle && <Typography sx={{ mt: 1, whiteSpace: 'pre-wrap', color: 'var(--on-night-muted)' }}>{subtitle}</Typography>}
  </Box>
}
