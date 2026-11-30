import Box from '@mui/material/Box'
import Link from '@mui/material/Link'

/** Subtle text return used on night surfaces, including the video player page. */
export function BackTo({ href, children }: { href: string; children: string }) {
  return <Box component="nav" aria-label="חזרה" sx={{ mb: 1.5 }}>
    <Link href={href} underline="hover" sx={{
      display: 'inline-flex', alignItems: 'center', gap: 0.75,
      minHeight: 44, minWidth: 44, maxWidth: '100%', px: 0.5,
      color: 'var(--on-night)', fontFamily: 'var(--font-heading)', fontWeight: 500,
      lineHeight: 1.35, textAlign: 'start', whiteSpace: 'normal',
    }}>
      <Box component="span" dir="ltr" aria-hidden="true" sx={{ fontSize: '1.15em', lineHeight: 1 }}>→</Box>
      {children}
    </Link>
  </Box>
}
