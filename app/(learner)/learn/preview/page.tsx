import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import NextLink from 'next/link'
import { requirePrivatePreview } from '../../_components/private-preview-access'
import { StoryboardCourseArt } from './_components/synthetic-course-art'

export default async function PrivatePreviewHome() {
  await requirePrivatePreview()
  return <Box sx={{ display: 'grid', gridTemplateColumns: {xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))'}, gap: 4, alignItems: 'center' }}>
    <Stack spacing={2} sx={{ minWidth: 0 }}>
      <Typography component="h1" sx={{ fontSize: {xs: 46, md: 78}, fontWeight: 800, lineHeight: 1.04 }}>דממה חיה</Typography>
      <Typography variant="h6" color="text.secondary">אימון לשקט נפשי</Typography>
      <Button component={NextLink} href="/learn/preview/dmama-haya" variant="contained" sx={{ minHeight: 48, alignSelf: 'flex-start' }}>
        לסקירת הקורס
      </Button>
    </Stack>
    <StoryboardCourseArt />
  </Box>
}
