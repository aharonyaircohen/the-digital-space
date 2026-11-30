import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import NextLink from 'next/link'

/** Subtle text return used on night surfaces, including the video player page. */
export function BackTo({ href, children }: { href: string; children: string }) {
  return <Box component="nav" aria-label="חזרה" sx={{ mb: 1.5 }}>
    <Link component={NextLink} href={href} underline="hover" sx={{
      display: 'inline-flex', alignItems: 'center', gap: 0.75,
      minHeight: 44, minWidth: 44, maxWidth: '100%', px: 0.5,
      color: 'var(--on-night)', fontFamily: 'var(--font-heading)', fontWeight: 500,
      lineHeight: 1.35, textAlign: 'start', whiteSpace: 'normal',
    }}>
      <Box component="span" dir="ltr" aria-hidden="true" sx={{ display: 'inline-flex', flex: '0 0 auto' }}>
        <Box component="svg" width="16" height="16" viewBox="0 0 16 16" sx={{ display: 'block' }}>
          <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </Box>
      </Box>
      {children}
    </Link>
  </Box>
}
