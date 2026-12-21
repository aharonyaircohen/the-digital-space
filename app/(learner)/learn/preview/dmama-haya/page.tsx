import {metadataForContent} from '../../../../../site/seo'
import Box from '@mui/material/Box'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { requirePrivatePreview } from '../../../_components/private-preview-access'
import { StoryboardCourseArt } from '../_components/synthetic-course-art'
import { StoryboardLessonNav } from '../_components/synthetic-lesson-nav'
import { LearnerButton } from '../../../_components/learner-link'

const overview = '/learn/preview/dmama-haya'

export default async function PrivatePreviewOverview({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  await requirePrivatePreview()

  if ((await searchParams).step === 'lesson') return <>
    <Typography color="text.secondary" sx={{ mt: 2 }}>דממה חיה</Typography>
    <StoryboardLessonNav />
    <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1, mt: 2 }}>
      <LearnerButton href={overview} variant="outlined" sx={{ minHeight: 44 }}>לסקירת הקורס</LearnerButton>
      <LearnerButton href="/learn" variant="outlined" sx={{ minHeight: 44 }}>לקורסים שלי</LearnerButton>
    </Stack>
  </>

  return <Box sx={{ maxWidth: 620, mx: 'auto' }}>
    <Stack spacing={2}>
      <Typography component="h1" variant="h3">דממה חיה</Typography>
      <Typography color="text.secondary">אימון לשקט נפשי</Typography>
      <StoryboardCourseArt compact />
      <LearnerButton href={overview + '?step=lesson'} variant="contained" sx={{ minHeight: 44, alignSelf: 'flex-start' }}>
        להתחלת שיעור הדוגמה
      </LearnerButton>
      <LearnerButton href="/learn/preview" variant="outlined" sx={{ minHeight: 44, alignSelf: 'flex-start' }}>לבית הדוגמה</LearnerButton>
    </Stack>
  </Box>
}

export const metadata = metadataForContent({path: '/learn', title: 'המרחב הדיגיטלי', robots: {index: false, follow: false}})
