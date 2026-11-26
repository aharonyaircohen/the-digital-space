import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { requirePrivatePreview } from '../../../_components/private-preview-access'
import { BackTo } from '../../../_components/portal-frame'
import { StoryboardCourseArt } from '../_components/synthetic-course-art'
import { StoryboardLessonNav } from '../_components/synthetic-lesson-nav'

const overview = '/learn/preview/dmama-haya'

export default async function PrivatePreviewOverview({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  await requirePrivatePreview()

  if ((await searchParams).step === 'lesson') return <>
    <BackTo href={overview}>לסקירת הקורס</BackTo>
    <Typography color="text.secondary" sx={{ mt: 2 }}>דממה חיה</Typography>
    <StoryboardLessonNav />
  </>

  return <Box sx={{ maxWidth: 620, mx: 'auto' }}>
    <BackTo href="/learn/preview">לחזרה לתצוגת הדוגמה</BackTo>
    <Stack spacing={2}>
      <Typography component="h1" variant="h3">דממה חיה</Typography>
      <Typography color="text.secondary">אימון לשקט נפשי</Typography>
      <StoryboardCourseArt compact />
      <Button href={overview + '?step=lesson'} variant="contained" sx={{ minHeight: 44, alignSelf: 'flex-start' }}>
        לשיעור לדוגמה
      </Button>
    </Stack>
  </Box>
}
