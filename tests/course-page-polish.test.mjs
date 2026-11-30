import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { isLessonComplete, lessonOutlineHeading, noLessonsCopy } from '../app/(learner)/_components/lesson-outline-copy.ts'
import { safetyNotice } from '../app/(learner)/_components/auth-notices.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('existing course and library copy stays verbatim', () => {
  const action = source('app/(learner)/_components/course-action.tsx')
  assert.match(action, /'כניסה לקורס'/)
  assert.match(action, /'המשך לקורס'/)
  assert.match(action, /'המשך מאיפה שעצרתי'/)

  const learn = source('app/(learner)/learn/page.tsx')
  assert.match(learn, /עדיין אין לך קורסים פתוחים/)
  assert.match(learn, /אם נרשמת עם חשבון אחר, אפשר לצאת ולהתחבר אליו\./)
  assert.doesNotMatch(learn, /kind="empty"/)

  const coursePage = source('app/(learner)/learn/[courseId]/page.tsx')
  assert.match(coursePage, /<BackTo href="\/learn">לקורסים שלי<\/BackTo>/)
  assert.equal(lessonOutlineHeading, 'סדר השיעורים')
  assert.equal(noLessonsCopy, 'עדיין לא נוספו שיעורים לקורס.')
  assert.match(source('app/(learner)/_components/lesson-outline.tsx'), /\{lessonOutlineHeading\}/)
  assert.match(source('app/(learner)/_components/lesson-outline.tsx'), /\{noLessonsCopy\}/)

  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /<BackTo href="\/learn">לקורסים שלי<\/BackTo>/)
  assert.doesNotMatch(video, /variant="outlined"[^>]*>לקורסים שלי/)

  assert.equal(safetyNotice, 'תרגול חווייתי, לא טיפול או תחליף לייעוץ מקצועי')
  assert.match(source('app/(learner)/_components/auth-notices.ts'), /noAccessTitle: 'אין גישה לקורס בחשבון הזה'/)
  assert.match(source('app/(learner)/_components/auth-notices.ts'), /noAccessBody: 'כדי לבחור חשבון Google אחר, יש לצאת ולהתחבר שוב\.'/)
})

test('the back link is a text control with a right-pointing chevron, not an outlined button', () => {
  const back = source('app/(learner)/_components/back-to.tsx')
  assert.match(back, /aria-label="חזרה"/)
  assert.match(back, /minHeight: 44/)
  assert.match(back, /dir="ltr"/)
  assert.match(back, /component="svg"/)
  assert.match(back, /<path d="[^"]+"[^>]*stroke="currentColor"/)
  assert.doesNotMatch(back, /→/)
  assert.doesNotMatch(back, /scaleX|transform/)
  assert.doesNotMatch(back, /variant="outlined"/)
  assert.match(back, /import \{ LearnerLink \} from '\.\/learner-link'/)
  assert.match(back, /<LearnerLink href=\{href\}/)
  assert.doesNotMatch(back, /import NextLink from 'next\/link'/)
  assert.doesNotMatch(back, /component=\{NextLink\}/)
  assert.match(source('app/(learner)/_components/portal-frame.tsx'), /export \{ BackTo \} from '\.\/back-to'/)
})

test('empty and no_access states show the mark and the help email', () => {
  const learn = source('app/(learner)/learn/page.tsx')
  assert.match(learn, /\/courses\/masa-banishima\/mark\.svg/)
  assert.match(learn, /<AuthHelpLine \/>/)
  assert.match(learn, /\.\.\.nightSurface/)

  const access = source('app/(learner)/_components/auth-card.tsx')
  assert.match(access, /export function AccessNoticeCard\([\s\S]*src=\{mark\}[\s\S]*<AuthNotice>\{view\.body\}<\/AuthNotice>/)
  assert.match(access, /const mark = '\/courses\/masa-banishima\/mark\.svg'/)
})

test('every course card has an art band and a serif title, including in a 2\+ grid', () => {
  const learn = source('app/(learner)/learn/page.tsx')
  assert.doesNotMatch(learn, /\{single && <Box aria-hidden sx=\{\{/)
  assert.match(learn, /\.\.\.courseArt/)
  assert.match(learn, /fontFamily: 'var\(--font-heading\)'/)
  assert.match(learn, /fontWeight: 500/)
  assert.doesNotMatch(learn, /fontWeight: 800/)
})

test('the lesson outline uses completedLessonIds for a check mark and does not add v3 copy', () => {
  assert.equal(isLessonComplete([3, 8], 8), true)
  assert.equal(isLessonComplete([3, 8], 4), false)
  assert.equal(isLessonComplete([], 1), false)

  const outline = source('app/(learner)/_components/lesson-outline.tsx')
  assert.match(outline, /isLessonComplete\(completedLessonIds, lesson\.id\)/)
  assert.match(outline, /aria-label=\{done \? `\$\{lesson\.title\}, הושלם` : undefined\}/)
  assert.doesNotMatch(outline, /חדש/)
  assert.doesNotMatch(outline, /להמשיך:/)
  assert.doesNotMatch(outline, /thumbnail|duration|youtube\.com\/vi/i)

  const coursePage = source('app/(learner)/learn/[courseId]/page.tsx')
  assert.match(coursePage, /<LessonOutline courseId=\{course\.id\} lessons=\{lessons\} completedLessonIds=\{progress\.completedLessonIds\} \/>/)
  assert.doesNotMatch(coursePage, /חדש/)
  assert.doesNotMatch(coursePage, /להמשיך:/)
})

test('the video lesson list shares the numbered card and check mark, using only the learner summary', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /import \{ CheckMark, LessonNumber \} from '\.\/lesson-card'/)
  assert.match(video, /const done = isLessonComplete\(summary\.completedLessonIds, lesson\.id\)/)
  assert.match(video, /\{done && <CheckMark \/>\}/)
  assert.match(video, /aria-label=\{done \? `\$\{lesson\.title\}, הושלם` : undefined\}/)
  assert.match(video, /<LessonNumber index=\{index \+ 1\} \/>/)
  assert.match(video, /<Card component="li" key=\{lesson\.id\} variant="outlined" sx=\{\{ borderRadius: 'var\(--r-md\)' \}\}>/)
  assert.match(video, /aria-pressed=\{current\}/)
  assert.match(video, /aria-current=\{current \? 'step' : undefined\}/)
  assert.match(video, /disabled=\{!ready\}/)
  assert.match(video, /onClick=\{\(\) => choose\(lesson, fromDrawer\)\}/)
  assert.match(video, /'&:focus-visible'/)
  assert.match(video, /label="שיעור נוכחי"/)
  assert.match(video, /<BackTo href="\/learn">לקורסים שלי<\/BackTo>/)
  // Desktop and the mobile drawer share the same lessonList() implementation.
  assert.match(video, /\{lessonList\(false\)\}/)
  assert.match(video, /\{lessonList\(true\)\}/)
  // Video lessons stay buttons that call choose(), not document links, and gain no v3 copy.
  assert.doesNotMatch(video, /component=\{Link\}/)
  assert.doesNotMatch(video, /href=\{`\/learn\/\$\{courseId\}\/\$\{lesson\.id\}`\}/)
  assert.doesNotMatch(video, /'חדש'|"חדש"|>חדש<|להמשיך:/)
  assert.doesNotMatch(video, /thumbnail|duration/i)

  const shared = source('app/(learner)/_components/lesson-card.tsx')
  assert.match(shared, /export function CheckMark/)
  assert.match(shared, /export function LessonNumber/)
  const outline = source('app/(learner)/_components/lesson-outline.tsx')
  assert.match(outline, /import \{ CheckMark, LessonNumber \} from '\.\/lesson-card'/)
  assert.match(outline, /\{done && <CheckMark \/>\}/)
})
