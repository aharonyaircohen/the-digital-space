import {metadataForContent} from '../../../site/seo'
import type { Metadata } from 'next'
import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { AuthHelpLine, nightSurface } from '../_components/auth-card'
import { LogoutButton } from '../_components/session-actions'
import { courseArt } from '../_components/course-art'
import { accountCopy } from '../_components/account-copy'
import { AccountNameEditor } from '../_components/account-name-editor'
import { loadEnrolledCourses } from '../_components/learner-data'
import { PageHeading, PortalFrame } from '../_components/portal-frame'
import { learnerCourseProgress, readCourseProgress } from '../../../progress/postgres'
import { ProgressMeter } from '../_components/progress-meter'
import { LearnerButton, LearnerLink } from '../_components/learner-link'

// Server component. Auth, enrollment and progress still come from the existing
// learnerSession-backed loaders; only the name card owns a client editor island
// that calls the dedicated POST /account/name route. The email stays read-only.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = metadataForContent({path: '/account', title: accountCopy.pageTitle, robots: {index: false, follow: false}})

export default async function AccountPage() {
  const { session, docs } = await loadEnrolledCourses()
  const { payload, user } = session
  const progress = await learnerCourseProgress(payload.db.pool, user.id, docs.map(course => course.id))

  const storedName = (user.name ?? '').trim()
  const email = user.email

  return (
    <PortalFrame signedIn>
      <Box sx={{ mb: { xs: 2, sm: 3.5 }, maxWidth: 580 }}>
        <PageHeading title={accountCopy.pageTitle} />
      </Box>
      <Stack spacing={2} sx={{ maxWidth: 680 }}>
        <Card component="section" aria-labelledby="account-name-heading" data-testid="account-name-card"
          variant="outlined" sx={{ borderRadius: 'var(--r-md)' }}>
          <CardContent sx={{ p: { xs: 2.25, sm: 3 }, '&:last-child': { pb: { xs: 2.25, sm: 3 } } }}>
            <Typography component="h2" id="account-name-heading" variant="h2" sx={{
              fontFamily: 'var(--font-heading)', fontWeight: 500, fontSize: 'var(--fs-h3)', mb: 1,
            }}>{accountCopy.nameLabel}</Typography>
            <AccountNameEditor initialName={storedName} />
          </CardContent>
        </Card>
        <Card variant="outlined" sx={{ borderRadius: 'var(--r-md)' }}>
          <CardContent sx={{ p: { xs: 2.25, sm: 3 }, '&:last-child': { pb: { xs: 2.25, sm: 3 } } }}>
            <Typography component="h2" variant="h2" sx={{
              fontFamily: 'var(--font-heading)', fontWeight: 500, fontSize: 'var(--fs-h3)', mb: 1,
            }}>{accountCopy.emailLabel}</Typography>
            <Typography component="p" dir="ltr" data-testid="account-email-value" sx={{ fontFamily: 'var(--font-body)' }}>{email}</Typography>
          </CardContent>
        </Card>
        <Box component="section" aria-labelledby="account-courses-heading">
          <Typography component="h2" id="account-courses-heading" variant="h2" sx={{
            fontFamily: 'var(--font-heading)', fontWeight: 500, fontSize: 'var(--fs-h3)', mb: 1.5,
          }}>{accountCopy.coursesHeading}</Typography>
          {docs.length === 0 ? (
            <Card variant="outlined" sx={{ ...nightSurface, maxWidth: 600 }}>
              <CardContent sx={{ p: { xs: 2.25, sm: 3 }, '&:last-child': { pb: { xs: 2.25, sm: 3 } } }}>
                <Stack spacing={1.5}>
                  <Box component="img" src="/courses/masa-banishima/mark.svg" alt="" width={48} height={48} sx={{ display: 'block' }} />
                  <Typography id="account-no-courses" component="h2" variant="h2" sx={{
                    fontFamily: 'var(--font-heading)', fontWeight: 500, color: 'var(--on-night)',
                  }}>{accountCopy.noCoursesTitle}</Typography>
                  <Typography sx={{ color: 'var(--on-night-muted)' }}>{accountCopy.noCoursesBody}</Typography>
                  <LearnerButton href="/learn" variant="outlined" sx={{ minHeight: 44 }}>{accountCopy.backToCourses}</LearnerButton>
                </Stack>
              </CardContent>
            </Card>
          ) : (
            <Box component="ul" sx={{
              m: 0, p: 0, listStyle: 'none', display: 'grid', gap: { xs: 1.5, sm: 2 }, maxWidth: 680,
              gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' },
            }}>
              {docs.map(course => {
                const summary = readCourseProgress(progress, course.id)
                const video = course.format === 'video'
                return <Card component="li" variant="outlined" key={course.id} sx={{
                  minWidth: 0, borderRadius: 'var(--r-lg)', display: 'flex', flexDirection: 'column',
                }}>
                  <Box aria-hidden sx={{ ...courseArt, height: { xs: 76, sm: 88 }, opacity: 0.93 }} />
                  <CardContent sx={{
                    px: { xs: 2.25, sm: 4 }, py: { xs: 2, sm: 3 }, flex: 1, display: 'flex', flexDirection: 'column',
                    alignItems: 'stretch', '&:last-child': { pb: { xs: 2.25, sm: 3.75 } },
                  }}>
                    <Typography component="p" color="text.secondary" sx={{
                      fontWeight: 700, fontSize: '0.8125rem', mb: 0.75,
                    }}>{video ? 'קורס וידאו' : 'קורס טקסט ומסמכים'}</Typography>
                    <Typography component="h2" variant="h2" sx={{
                      fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.23,
                      fontSize: 'var(--fs-h3)',
                    }}>
                      <LearnerLink href={`/learn/${course.id}`}>{course.title}</LearnerLink>
                    </Typography>
                    <Box sx={{ mt: 'auto', pt: 2, inlineSize: { xs: '100%', sm: 260 }, maxWidth: '100%' }}>
                      <ProgressMeter summary={summary} />
                    </Box>
                  </CardContent>
                </Card>
              })}
            </Box>
          )}
        </Box>
      </Stack>
      <Stack spacing={2} sx={{ maxWidth: 680 }}>
        <Card variant="outlined" sx={{ ...nightSurface }}>
          <CardContent sx={{ p: { xs: 2.25, sm: 3 }, '&:last-child': { pb: { xs: 2.25, sm: 3 } } }}>
            <Stack spacing={1.5}>
              <AuthHelpLine />
              <LogoutButton />
            </Stack>
          </CardContent>
        </Card>
      </Stack>
    </PortalFrame>
  )
}
