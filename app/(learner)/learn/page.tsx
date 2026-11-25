import type { Metadata } from 'next'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Link from '@mui/material/Link'
import Typography from '@mui/material/Typography'
import { learnerSession, visibleDocs } from '../_components/learner-data'
import { PageHeading, PortalFrame } from '../_components/portal-frame'

export const metadata: Metadata = { title: 'הקורסים שלי' }

export default async function LearnPage({searchParams}: {searchParams: Promise<{notice?: string}>}) {
  const {notice} = await searchParams
  const { payload, user, overrideAccess } = await learnerSession()
  const docs = await visibleDocs(() => payload.find({ collection: 'courses', user, overrideAccess, depth: 0, sort: 'title', pagination: false }))
  return <PortalFrame signedIn>
    <PageHeading eyebrow="אזור לימוד" title="הקורסים שלי" subtitle="כאן נמצאים הקורסים שקיבלת אליהם גישה." />
    {notice === 'no_access' && <Alert severity="info" sx={{ mb: 2 }}>
      אין גישה לקורס בחשבון Google שנבחר. כדי לבחור חשבון אחר, יש לצאת ולהתחבר שוב.
    </Alert>}
    {docs.length === 0 ? <Alert severity="info">עדיין אין קורסים פתוחים עבורך. אפשר לפנות לצוות לבדיקת ההרשמה.</Alert> : (
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {docs.map(course => <Card component="li" variant="outlined" key={course.id}>
          <CardContent sx={{ p: 2.5 }}>
            <Typography component="h2" variant="h6" sx={{ fontWeight: 700 }}>
              <Link href={`/learn/${course.id}`} underline="hover">{course.title}</Link>
            </Typography>
            {course.description && <Typography color="text.secondary" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>{course.description}</Typography>}
          </CardContent>
        </Card>)}
      </Box>
    )}
  </PortalFrame>
}
