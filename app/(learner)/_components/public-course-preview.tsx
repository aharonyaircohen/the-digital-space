import type { ReactNode } from 'react'
import Box from '@mui/material/Box'
import Container from '@mui/material/Container'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { LearnerButton } from './learner-link'

export type PublicCoursePreviewData = {
  title: string
  summary: string
  heading: string
  description: string
  highlights: string[]
  overviewHref: string
  signInHref: string
}

type PreviewProps = { course: PublicCoursePreviewData }

const titleStyles = {
  fontFamily: 'Georgia, "Times New Roman", serif',
  fontSize: { xs: 'clamp(2.55rem, 10vw, 3.75rem)', md: 'clamp(3.5rem, 6vw, 6rem)' },
  lineHeight: 1.06,
  fontWeight: 700,
  margin: 0,
  maxWidth: '13ch',
}

const actionStyles = {
  minHeight: 48,
  px: 3,
  borderRadius: 'var(--r-lg)',
  alignSelf: 'flex-start',
  '&:focus-visible': { outlineColor: 'text.primary', outlineOffset: 4 },
}

const rim = ['var(--learner-stillness-rim-1)', 'var(--learner-stillness-rim-2)', 'var(--learner-stillness-rim-3)', 'var(--learner-stillness-rim-4)', 'var(--learner-stillness-rim-5)', 'var(--learner-stillness-rim-6)', 'var(--learner-stillness-rim-7)', 'var(--learner-stillness-rim-8)']

function StillnessArt() {
  return (
    <Box
      aria-hidden="true"
      sx={{
        aspectRatio: { xs: '4 / 3', sm: '5 / 4', md: '1 / 1' },
        minWidth: 0,
        bgcolor: 'var(--learner-stillness-surface)',
        borderRadius: '48% 48% 1rem 1rem / 38% 38% 1rem 1rem',
        overflow: 'hidden',
        border: '1px solid',
        borderColor: 'divider',
        '& svg': { width: '100%', height: '100%', display: 'block' },
      }}
    >
      <svg aria-hidden="true" focusable="false" viewBox="0 0 640 640" preserveAspectRatio="xMidYMid slice">
        <defs>
          <radialGradient id="tds-stillness-sky" cx="50%" cy="63%" r="68%">
            <stop stopColor="var(--learner-stillness-sky-start)" />
            <stop offset=".44" stopColor="var(--learner-stillness-sky-mid)" />
            <stop offset="1" stopColor="var(--learner-stillness-sky-end)" />
          </radialGradient>
          <radialGradient id="tds-stillness-halo">
            <stop stopColor="var(--learner-stillness-halo-start)" stopOpacity=".67" />
            <stop offset="1" stopColor="var(--learner-stillness-halo-end)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="tds-stillness-sun" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="var(--learner-stillness-sun-start)" />
            <stop offset="1" stopColor="var(--learner-stillness-sun-end)" />
          </linearGradient>
        </defs>
        <path fill="url(#tds-stillness-sky)" d="M0 0h640v640H0z" />
        <circle cx="320" cy="337" r="226" fill="url(#tds-stillness-halo)" />
        <path d="M226 374a94 94 0 0 1 188 0z" fill="url(#tds-stillness-sun)" />
        <path d="M-30 375c144-12 216-18 350 0s229 17 350 0v305H-30z" fill="var(--learner-stillness-water)" />
        {rim.map((color, index) => (
          <ellipse
            key={color}
            cx="320"
            cy={396 + index * 13}
            rx={48 + index * 35}
            ry={3 + index * 3.8}
            fill="none"
            stroke={color}
            strokeWidth={1.65 - index / 10}
            opacity={0.86 - index * 0.06}
          />
        ))}
        <circle cx="118" cy="193" r="2" fill="var(--learner-stillness-star)" opacity=".65" />
        <circle cx="470" cy="141" r="2.5" fill="var(--learner-stillness-star)" opacity=".75" />
        <circle cx="507" cy="243" r="1.5" fill="var(--learner-stillness-star)" opacity=".55" />
      </svg>
    </Box>
  )
}

function PreviewStage({ children }: { children: ReactNode }) {
  return (
    <Container maxWidth="lg" sx={{ py: { xs: 5, sm: 7, md: 10 } }}>
      <Box sx={{
        display: 'grid',
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) minmax(0, 1fr)' },
        alignItems: 'center',
        gap: { xs: 5, sm: 7, md: 9 },
      }}>
        {children}
        <StillnessArt />
      </Box>
    </Container>
  )
}

export function PublicHome({ course }: PreviewProps) {
  return (
    <PreviewStage>
      <Stack spacing={{ xs: 2.25, sm: 3 }} sx={{ minWidth: 0 }}>
        <Typography component="p" color="primary.main" sx={{ fontWeight: 700 }}>המרחב הדיגיטלי</Typography>
        <Typography component="h1" sx={titleStyles}>{course.heading}</Typography>
        <Typography component="p" color="text.secondary" sx={{ maxWidth: '42ch', fontSize: { xs: '1.12rem', md: '1.27rem' }, lineHeight: 1.75 }}>
          {course.summary}
        </Typography>
        <LearnerButton href={course.overviewHref} variant="contained" sx={actionStyles}>להכיר את {course.title}</LearnerButton>
      </Stack>
    </PreviewStage>
  )
}

export function PublicCourseOverview({ course, continueLabel = "כניסה ללומדים" }: PreviewProps & {continueLabel?: string}) {
  return (
    <>
      <PreviewStage>
        <Stack spacing={{ xs: 2.25, sm: 3 }} sx={{ minWidth: 0 }}>
          <Typography component="p" color="primary.main" sx={{ fontWeight: 700 }}>קורס במרחב הדיגיטלי</Typography>
          <Typography component="h1" sx={titleStyles}>{course.title}</Typography>
          <Typography component="p" color="text.secondary" sx={{ maxWidth: '46ch', fontSize: { xs: '1.12rem', md: '1.27rem' }, lineHeight: 1.75 }}>
            {course.description}
          </Typography>
          <LearnerButton href={course.signInHref} variant="contained" sx={actionStyles}>{continueLabel}</LearnerButton>
        </Stack>
      </PreviewStage>
      {course.highlights.length > 0 && (
        <Container component="section" aria-labelledby="tds-preview-highlights" maxWidth="lg" sx={{ pb: { xs: 7, md: 10 } }}>
          <Box sx={{ borderBlockStart: '1px solid', borderColor: 'divider', pt: { xs: 4, md: 5 } }}>
            <Typography id="tds-preview-highlights" component="h2" variant="h4" sx={{ fontWeight: 700 }}>
              מה מחכה בקורס
            </Typography>
            <Box component="ol" sx={{
              display: 'grid',
              gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(3, minmax(0, 1fr))' },
              gap: 2,
              mt: 3,
              mb: 0,
              paddingInlineStart: 3,
            }}>
              {course.highlights.map((highlight, index) => (
                <Box component="li" key={`${index}-${highlight}`} sx={{
                  bgcolor: 'var(--paper)',
                  color: 'var(--ink)',
                  border: '1px solid',
                  borderColor: 'var(--line-paper)',
                  borderRadius: 'var(--r-lg)',
                  p: 2.5,
                  lineHeight: 1.65,
                  '&::marker': { color: 'primary.main', fontWeight: 700 },
                }}>
                  {highlight}
                </Box>
              ))}
            </Box>
          </Box>
        </Container>
      )}
    </>
  )
}
