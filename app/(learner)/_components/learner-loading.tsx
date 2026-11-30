import Box from '@mui/material/Box'
import Container from '@mui/material/Container'

export type LearnerLoadingVariant = 'courses' | 'course' | 'lesson'

/** Static U2 placeholders for /learn; never renders the app shell or loads learner navigation. */
export function LearnerLoading({ variant }: { variant: LearnerLoadingVariant }) {
  return <Box sx={{ minHeight: '100svh', bgcolor: 'var(--night)', color: 'var(--on-night)' }}>
    <Box aria-hidden="true" sx={{
      height: 'var(--header-h)', display: 'flex', alignItems: 'center', px: { xs: 2, sm: 3 },
      bgcolor: 'var(--night)', borderBottom: '1px solid var(--line)',
    }}>
      <Box sx={{ width: 32, height: 32, borderRadius: 'var(--r-sm)', bgcolor: 'var(--water)', opacity: 0.7 }} />
      <Bar width={{ xs: 88, sm: 140 }} tone="var(--on-night-muted)" sx={{ marginInlineStart: 1.25 }} />
      <Box sx={{ width: 44, height: 44, borderRadius: 'var(--r-pill)', bgcolor: 'var(--line)', marginInlineStart: 'auto' }} />
    </Box>
    <Container component="main" sx={{ py: { xs: 2.25, sm: 4 } }}>
      <Box role="status" aria-live="polite" aria-atomic="true" sx={{
        mb: 2, color: 'var(--water)', fontFamily: 'var(--font-body)', fontSize: 'var(--fs-small)',
      }}>טוען…</Box>
      <Box aria-hidden="true" sx={{ display: 'grid', gap: 2 }}>
        {variant === 'courses' && <CoursesSkeleton />}
        {variant === 'course' && <CourseSkeleton />}
        {variant === 'lesson' && <LessonSkeleton />}
      </Box>
    </Container>
  </Box>
}

function Bar({ width, height = 12, tone = 'var(--ink-muted)', sx }: {
  width: number | string | { xs: number; sm: number }; height?: number; tone?: string; sx?: object
}) {
  return <Box sx={{ width, height, borderRadius: 'var(--r-pill)', bgcolor: tone, opacity: 0.55, ...sx }} />
}

function CoursesSkeleton() {
  return <>
    <Box sx={{ maxWidth: 580, display: 'grid', gap: 1.25 }}>
      <Bar width="45%" height={28} tone="var(--water)" />
      <Bar width="70%" />
    </Box>
    <Box sx={{
      display: 'grid', gap: { xs: 1.5, sm: 2 },
      gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' },
    }}>
      {[0, 1].map(i => <Box key={i} sx={{
        bgcolor: 'var(--paper)', border: '1px solid var(--line-paper)', borderRadius: 'var(--r-md)', overflow: 'hidden',
      }}>
        <Box sx={{ height: { xs: 76, sm: 88 }, bgcolor: 'var(--paper-2)' }} />
        <Box sx={{ p: 2.25, display: 'grid', gap: 1.25 }}>
          <Bar width="40%" height={10} />
          <Bar width="80%" height={20} tone="var(--ink)" />
          <Bar width="100%" />
          <Bar width="65%" />
          <Bar width="100%" height={8} />
          <Bar width="100%" height={46} tone="var(--green)" />
        </Box>
      </Box>)}
    </Box>
  </>
}

function CourseSkeleton() {
  return <>
    <Bar width={120} height={10} tone="var(--water)" />
    <Box sx={{ mb: 1, display: 'grid', gap: 1.25 }}>
      <Bar width="32%" height={10} tone="var(--water)" />
      <Bar width="70%" height={32} tone="var(--ink)" />
    </Box>
    {[0, 1, 2].map(i => <Box key={i} sx={{
      p: 2, display: 'flex', alignItems: 'center', gap: 1.5,
      bgcolor: 'var(--paper)', border: '1px solid var(--line-paper)', borderRadius: 'var(--r-md)',
    }}>
      <Box sx={{ width: 32, height: 32, flexShrink: 0, borderRadius: 'var(--r-pill)', bgcolor: 'var(--paper-2)' }} />
      <Bar width={`${[82, 65, 74][i]}%`} height={16} tone="var(--ink)" />
    </Box>)}
  </>
}

function LessonSkeleton() {
  return <>
    <Bar width={120} height={10} tone="var(--water)" />
    <Box sx={{ mb: 1, display: 'grid', gap: 1.25 }}>
      <Bar width="32%" height={10} tone="var(--water)" />
      <Bar width="65%" height={32} tone="var(--ink)" />
      <Bar width="40%" />
    </Box>
    <Box sx={{ p: { xs: 2.5, sm: 4 }, display: 'grid', gap: 1.5,
      bgcolor: 'var(--paper)', border: '1px solid var(--line-paper)', borderRadius: 'var(--r-md)',
    }}>
      {['96%', '88%', '92%', '60%', '90%', '78%'].map((width, i) => <Bar key={i} width={width} />)}
    </Box>
    <Box sx={{ height: 64, bgcolor: 'var(--paper-2)', borderRadius: 'var(--r-md)' }} />
    <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' } }}>
      {[0, 1].map(i => <Box key={i} sx={{ p: 1.5, display: 'grid', gap: 1,
        bgcolor: 'var(--paper)', border: '1px solid var(--line-paper)', borderRadius: 'var(--r-md)',
      }}>
        <Bar width="100%" height={44} tone="var(--water)" />
        <Bar width="60%" height={10} />
      </Box>)}
    </Box>
  </>
}
