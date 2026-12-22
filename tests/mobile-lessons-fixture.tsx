'use client'
import { createRoot } from 'react-dom/client'
import { LearnerTheme } from '../app/(learner)/_components/learner-theme'
import { VideoCourse } from '../app/(learner)/_components/video-course'
import { SiteHeader } from '../app/(learner)/_components/site-header'
import { SiteBreadcrumbs } from '../app/(learner)/_components/site-breadcrumbs'

const lessons = Array.from({ length: 10 }, (_, index) => ({ id: index + 1, title: `Lesson ${index + 1}`, videoId: 'abcdefghijk' }))
createRoot(document.getElementById('root')!).render(<LearnerTheme>
  <SiteHeader signedIn courses={[]} />
  <SiteBreadcrumbs links={[{ href: "/learn", label: "לקורסים שלי" }]} />
  <main style={{ maxWidth: 1120, padding: 16, margin: 'auto' }}>
    <h1 id="course-heading-4" tabIndex={-1}>Course</h1>
    <VideoCourse courseId={4} learnerId={6} lessons={lessons} initialLessonId={2}
      progress={{ completedLessonIds: [1], total: 10, completed: 1, percent: 10, complete: false, resumeLessonId: 2 }}
      playbackSeconds={{}} playback={[]} />
  </main>
</LearnerTheme>)
