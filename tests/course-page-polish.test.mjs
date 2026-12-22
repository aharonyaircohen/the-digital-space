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
  // The resume CTA is tied to a real saved minute, not just a viewed lesson.
  assert.match(action, /resumePositionSeconds/)
  assert.match(action, /const hasSavedMinute = resumeLessonId !== null && resumePositionSeconds > 0/)
  assert.match(action, /hasSavedMinute \? 'המשך מאיפה שעצרתי'/)
  assert.match(action, /buildLessonUrl\(courseId, resumeLessonId\)/)
  assert.match(action, /<ContinueHint target=\{\{lesson: resumeLesson, positionSeconds: resumePositionSeconds, timeLabel\}\} \/>/)

  const learn = source('app/(learner)/learn/page.tsx')
  assert.match(learn, /releasedLessonProgressSnapshot\(payload\.db\.pool, user\.id, videoCourses\)/)
  // The card resolves its continue target the same way the course page does.
  assert.match(learn, /findContinueTarget\(playableLessons, summary\.completedLessonIds, playbackByCourse\.get\(course\.id\) \?\? \[\]\)/)
  assert.doesNotMatch(learn, /playbackSeconds\.get\(summary\.resumeLessonId\)/)
  assert.match(learn, /resumeLessonId=\{resumeLessonId\} resumePositionSeconds=\{resumePositionSeconds\}/)
  assert.match(learn, /resumeLesson=\{resumeLesson\} video=\{video\}/)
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
  assert.match(video, /<LessonNavigation courseId=\{courseId\} currentId=\{selected\.id\}/)
  assert.doesNotMatch(video, /variant="outlined"[^>]*>לקורסים שלי/)

  assert.equal(safetyNotice, 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי')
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

test('the video lesson list shares lessonList() and shows thumbnails, durations and exclusive badges', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  assert.match(video, /import \{ CheckMark, LessonNumber \} from '\.\/lesson-card'/)
  assert.match(video, /const done = isLessonComplete\(summary\.completedLessonIds, lesson\.id\)/)
  assert.match(video, /\{done && <CheckMark \/>\}/)
  assert.match(video, /const badge = recordingBadge\(\{/)
  assert.match(video, /const duration = formatDurationLabel\(lesson\.durationSeconds\)/)
  assert.match(video, /<VideoThumbnail videoId=\{lesson\.videoId\} width=\{80\}/)
  assert.match(source('app/(learner)/_components/video-thumbnail.tsx'), /youtubeThumbnailUrl\(videoId\)/)
  assert.match(video, /const ariaLabel = recordingAriaLabel\(lesson\.title, badge, duration, \{ index: index \+ 1, current \}\)/)
  assert.match(video, /aria-label=\{ariaLabel\}/)
  assert.match(video, /\{badge === 'in_progress' && (?:<>\s*\{['"] ['"]\}\s*)?<Chip[^>]*label=\{recordingStateLabel\(badge\)\}/)
  assert.match(video, /\{badge === 'new' && (?:<>\s*\{['"] ['"]\}\s*)?<Chip[^>]*label=\{recordingStateLabel\(badge\)\}/)
  assert.match(video, /<LessonNumber index=\{index \+ 1\} \/>/)
  assert.match(video, /<Card component="li" key=\{lesson\.id\} variant="outlined" sx=\{\{ borderRadius: 'var\(--r-md\)' \}\}>/)
  assert.match(video, /aria-pressed=\{current\}/)
  assert.match(video, /aria-current=\{current \? 'step' : undefined\}/)
  assert.match(video, /disabled=\{!ready\}/)
  assert.match(video, /onClick=\{\(\) => choose\(video, fromDrawer\)\}/)
  assert.match(video, /'&:focus-visible'/)
  assert.match(video, /label="שיעור נוכחי"/)
  assert.match(video, /<LessonNavigation courseId=\{courseId\} currentId=\{selected\.id\}/)
  // The continue card is rendered above the list and uses the shared target helper.
  assert.match(video, /findContinueTarget\(available, summary\.completedLessonIds/)
  assert.match(video, /<ContinueCard target=\{continueTarget\}/)
  assert.match(video, /gridTemplateAreas:/)
  // Mobile navigation stays first; omitting continue leaves no empty grid row.
  assert.match(video, /gridTemplateAreas: continueTarget/)
  assert.match(video, /\{ xs: '"navigation" "continue" "player"', md: '"continue continue" "lessons player"' \}/)
  assert.match(video, /\{ xs: '"navigation" "player"', md: '"lessons player"' \}/)
  assert.doesNotMatch(video, /gridTemplateAreas: \{\s*xs: '"continue" "player"'/)
  // Desktop and the mobile drawer share the same lessonList() implementation.
  assert.match(video, /\{lessonList\(false\)\}/)
  assert.match(video, /\{lessonList\(true\)\}/)
  // Video lessons stay buttons that call choose(), not document links.
  assert.doesNotMatch(video, /component=\{Link\}/)
  assert.doesNotMatch(video, /href=\{`\/learn\/\$\{courseId\}\/\$\{lesson\.id\}`\}/)

  const learner = source('progress/learner.ts')
  assert.match(learner, /'בצפייה'/)
  assert.match(learner, /'חדש'/)
  assert.match(learner, /export function continueLabel/)
  assert.match(learner, /return `להמשיך: \$\{title\} · מ-\$\{timeLabel\}`/)
  assert.match(learner, /NEW_RECORDING_WINDOW_HOURS = 48/)

  const continueCard = source('app/(learner)/_components/continue-lesson.tsx')
  assert.match(continueCard, /import \{ continueLabel/)
  assert.match(continueCard, /aria-label=\{label\}/)
  assert.match(source('app/(learner)/_components/video-thumbnail.tsx'), /alt=""/)
  assert.match(continueCard, /reduceMotion \? 'none'/)
  assert.match(continueCard, /export function ContinueHint/)

  const shared = source('app/(learner)/_components/lesson-card.tsx')
  assert.match(shared, /export function CheckMark/)
  assert.match(shared, /export function LessonNumber/)
  const outline = source('app/(learner)/_components/lesson-outline.tsx')
  assert.match(outline, /import \{ CheckMark, LessonNumber \} from '\.\/lesson-card'/)
  assert.match(outline, /\{done && <CheckMark \/>\}/)
})

test('video lesson title stays readable on narrow rows and never collapses letter-by-letter', () => {
  const video = source('app/(learner)/_components/video-course.tsx')
  // Row may wrap metadata to another line, but the title must keep a sensible width.
  assert.match(video, /flexWrap: 'wrap'/)
  assert.match(video, /minWidth: 'min\(100%, 8rem\)'/)
  assert.match(video, /overflowWrap: 'normal'/)
  assert.match(video, /wordBreak: 'normal'/)
  assert.match(video, /flex: '1 1 auto'/)
  // Title must not inherit the global anywhere wrap that caused vertical stacking.
  assert.doesNotMatch(video, /minWidth: 0, flex: 1, fontWeight: current \? 700 : 500/)
})

test('lesson reading and the video player use the shared type, spacing and radius tokens', () => {
  const lessonPage = source('app/(learner)/learn/[courseId]/[lessonId]/page.tsx')
  // The document body gets a comfortable measure and token line-height, not a magic 1.8.
  const body = source('app/(learner)/_components/lesson-body.tsx')
  assert.match(lessonPage, /<LessonBody body=\{lesson\.body\}/)
  assert.match(body, /maxWidth: 'var\(--reading\)'/)
  assert.match(body, /\.\.\.readingTextStyles/)
  assert.match(source('app/(learner)/_components/reading-text.ts'), /lineHeight: 'var\(--lh-body\)'/)
  assert.doesNotMatch(lessonPage, /lineHeight: 1\.8/)
  assert.match(lessonPage, /var\(--s-[4-7]\)/)

  const video = source('app/(learner)/_components/video-course.tsx')
  // The player heading keeps its accessible name, ref and tabIndex but uses heading tokens.
  assert.match(video, /ref=\{playerHeading\} id=\{/)
  assert.match(video, /tabIndex=\{-1\}/)
  assert.match(video, /fontFamily: 'var\(--font-heading\)'/)
  assert.match(video, /fontSize: 'var\(--fs-h[23]\)'/)
  assert.match(video, /lineHeight: 'var\(--lh-heading\)'/)
  assert.doesNotMatch(video, /fontSize: \{ xs: 18, sm: 22 \}/)
  assert.doesNotMatch(video, /fontWeight: 800/)
  // Title, meta row, 16:9 player, helper, progress and next-lesson controls share tokens.
  assert.match(video, /aspectRatio: '16 \/ 9', borderRadius: 'var\(--r-md\)'/)
  assert.match(video, /mb: 'var\(--s-[3-6]\)'/)
  assert.match(source('app/(learner)/_components/lesson-navigation.tsx'), /mt: 'var\(--s-[3-6]\)'/)
  assert.match(video, /gap: 'var\(--s-[3-6]\)'/)
  assert.match(video, /fontSize: 'var\(--fs-small\)'/)

  const progress = source('app/(learner)/_components/lesson-progress.tsx')
  assert.match(progress, /my: 'var\(--s-[4-6]\)'/)

  // The narrow-row title-wrap fix from #160 is unaffected.
  assert.match(video, /minWidth: 'min\(100%, 8rem\)'/)
  assert.match(video, /overflowWrap: 'normal'/)
  assert.match(video, /wordBreak: 'normal'/)
})
