import Box from '@mui/material/Box'

/** Shared completion mark so document and video lesson lists look the same. */
export function CheckMark() {
  return <Box component="span" aria-hidden sx={{
    display: 'grid', placeItems: 'center', width: 22, height: 22, flex: '0 0 auto',
    borderRadius: '50%', bgcolor: 'var(--green)', color: 'var(--paper)',
    '[data-dark] &': { color: 'var(--on-night)' },
  }}>
    <Box component="svg" width="12" height="12" viewBox="0 0 12 12" sx={{ display: 'block' }}>
      <path d="M2.2 6.2 4.7 8.7 9.8 3.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </Box>
  </Box>
}

/** Shared numbered badge used by both lesson lists. */
export function LessonNumber({ index }: { index: number }) {
  return <Box aria-hidden sx={{
    width: 30, height: 30, borderRadius: '50%', display: 'grid', placeItems: 'center',
    bgcolor: 'var(--tds-lesson-badge, var(--learner-lesson-badge-fallback))', flex: '0 0 auto',
    fontFamily: 'var(--font-heading)', fontWeight: 500, color: 'var(--ink)',
  }}>{index}</Box>
}
