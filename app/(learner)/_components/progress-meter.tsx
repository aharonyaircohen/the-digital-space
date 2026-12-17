import Box from '@mui/material/Box'
import LinearProgress from '@mui/material/LinearProgress'
import Typography from '@mui/material/Typography'
import type { ProgressSummary } from '../../../progress/domain'

export function ProgressMeter({summary}: {summary: ProgressSummary}) {
  return <Box sx={{my: 1.5}}>
    <Typography component="p" variant="body2" color="text.secondary" sx={{mb: 0.75}}>
      {summary.complete ? <strong role="status">הקורס הושלם</strong>
        : summary.total ? <>{summary.completed} מתוך {summary.total} שיעורים הושלמו · <bdi>{summary.percent}%</bdi></>
        : 'עדיין אין שיעורים שפורסמו'}
    </Typography>
    <LinearProgress variant="determinate" value={summary.percent} aria-label="התקדמות בקורס" sx={{height: 8, borderRadius: 'var(--r-lg)'}} />
  </Box>
}
