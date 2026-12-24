'use client'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import { createRoot } from 'react-dom/client'
import { LearnerTheme } from '../app/(learner)/_components/learner-theme'
import { SiteChrome } from '../app/(learner)/_components/site-chrome'
import { RouteFade } from '../app/(learner)/_components/route-fade'
import { PortalFrame } from '../app/(learner)/_components/portal-frame'
import { APPROVED_DISCLAIMER } from '../staging/chronic-dehydration-disclaimer.mjs'
import { VideoCourse } from '../app/(learner)/_components/video-course'
import { LessonBody } from '../app/(learner)/_components/lesson-body'
import { LessonNavigation, WrittenLessonFocus } from '../app/(learner)/_components/lesson-navigation'
import { usePathname } from './lesson-ux-router.mjs'
import type { Lesson } from '../payload-types'

const text = (value: string) => ({ type: 'text', version: 1, text: value, format: 0, mode: 'normal', style: '', detail: 0 })
const paragraph = (children: unknown[] = []) => ({ type: 'paragraph', version: 1, direction: 'rtl', format: '', indent: 0, children })
const body = { root: { type: 'root', version: 1, direction: 'rtl', format: '', indent: 0, children: [paragraph(), paragraph([text('תוכן השיעור')]), paragraph([{ type: 'link', version: 1, children: [text('YouTube prose')], fields: { url: '//m.YouTube.com/watch?v=x', linkType: 'custom', newTab: true } }]), paragraph([{ type: 'autolink', version: 1, children: [text('Keep this prose')], fields: { url: 'https://youtu.be/x', linkType: 'custom' } }]), paragraph([{ type: 'link', version: 1, children: [text('Allowed resource')], fields: { url: 'https://youtube.com.example.org/resource', linkType: 'custom' } }]), paragraph()] } } as Lesson['body']
const empty = { root: { ...body!.root, children: [paragraph(), paragraph()] } } as Lesson['body']
const videoLessons = Array.from({ length: 30 }, (_, index) => ({ id: index === 0 ? 51 : index === 1 ? 83 : 100 + index, title: index === 29 ? 'תוכן השיעור '.repeat(16) : `שיעור ${index + 1}`, videoId: 'abcdefghijk', body: index === 1 ? empty : body }))
const closing = { id: 7, title: 'תוכן השיעור', body }
const params = new URLSearchParams(location.search)
const sticky = params.has('sticky')
if (sticky) videoLessons[0].body = { root: { ...body!.root, children: [
  ...APPROVED_DISCLAIMER.split('\n\n').map((value: string) => paragraph([text(value)])),
  ...Array.from({ length: 60 }, () => paragraph([text('תוכן השיעור '.repeat(16))])),
] } } as Lesson['body']
const single = params.has('single')
const noVideos = params.has('written-only') || params.has('empty')
const outline = params.has('empty') ? [] : params.has('written-only') ? [closing, ...(!params.has('one-written') ? [{...closing, id: 8}] : [])] : single ? [videoLessons[0]] : [videoLessons[0], closing, ...videoLessons.slice(1)]
const progress = { completedLessonIds: [], total: 31, completed: 0, percent: 0, complete: false, resumeLessonId: null }
function Fixture() {
  const pathname = usePathname()
  const written = pathname === '/learn/4/7'
  return <LearnerTheme><SiteChrome signedIn courses={[]} breadcrumbLinks={[{href: '/learn', label: 'קורס'}]}><RouteFade><PortalFrame wide variant={written ? undefined : 'lesson-workspace'}>
    <Typography component="h1" variant="h1" id="course-heading-4" tabIndex={-1} sx={{fontSize: {xs: 29, sm: 40}, mb: {xs: 1.5, sm: 2.5}}}>{written ? closing.title : params.has('extras') ? 'קורס '.repeat(24) : 'קורס'}</Typography>
    {params.has('extras') && <Box data-course-extras sx={{display: 'contents'}}>{Array.from({length: 12}, (_,index) => <p key={index}><Button data-extra-control={index}>Fixture optional tool {index + 1}</Button></p>)}</Box>}
    {written ? <><WrittenLessonFocus /><LessonBody body={body} title={closing.title} framed /><LessonNavigation courseId={4} currentId={7} lessons={outline} /></>
      : <VideoCourse courseId={4} learnerId={6} lessons={noVideos ? [] : single ? videoLessons.slice(0, 1) : videoLessons} outline={outline} initialLessonId={51} progress={progress} playbackSeconds={params.has('continue') ? {51: 120} : {}} playback={params.has('continue') ? [{lessonId: 51, positionSeconds: 120, lastPositionCapturedAt: '2026-12-22T00:00:00.000Z'}] : []} />}
  </PortalFrame></RouteFade></SiteChrome></LearnerTheme>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
