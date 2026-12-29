import {richLessonBody, richBodyText, cleanSourceText} from './chronic-dehydration-rich-text.mjs'
import {isDeepStrictEqual} from 'node:util'
import {createHash} from 'node:crypto'

export const SOURCE_SHA256 = '9816b9020ed3cb02b8266041816b26354ab7c785813c430a03eb8f1c79fdb108'
export const ORIGIN = 'https://course-hub-private-preview.onrender.com'
export const SERVICE = 'srv-dc3hk5gu01pc73emb7n0'
export const sha256 = value => createHash('sha256').update(value).digest('hex')
export function requireSafeId(id) {
  if (!Number.isSafeInteger(id) || id <= 3 || [17530, 17532].includes(id)) throw new Error('UNSAFE_ID')
  return id
}

// Store literal source with explicit line breaks. No Markdown normalization,
// copy editing, or conversion that could change whitespace or punctuation.
export function textBody(text) {
  const children = text.split('\n').flatMap((line, index) => [
    ...(index ? [{type: 'linebreak', version: 1}] : []),
    ...(line ? [{type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text: line}] : []),
  ])
  return {root: {type: 'root', version: 1, direction: 'rtl', indent: 0, format: '', children: [
    {type: 'paragraph', version: 1, direction: 'rtl', indent: 0, format: '', children},
  ]}}
}

export function bodyText(body) {
  const paragraphs = body?.root?.children
  if (!Array.isArray(paragraphs) || paragraphs.length !== 1 || paragraphs[0].type !== 'paragraph') throw new Error('INVALID_BODY')
  return paragraphs[0].children.map(node => {
    if (node.type === 'linebreak') return '\n'
    if (node.type === 'text' && typeof node.text === 'string') return node.text
    throw new Error('INVALID_BODY_NODE')
  }).join('')
}

export function makePlan(source) {
  if (sha256(source) !== SOURCE_SHA256) throw new Error('SOURCE_HASH_MISMATCH')
  const text = source.toString('utf8')
  const start = text.indexOf('## שיעור 1: מהי התייבשות כרונית\n')
  const end = text.indexOf('<!--UNITS-ADDED-->\n# יחידה 2:', start)
  if (start < 0 || end <= start) throw new Error('SOURCE_BOUNDARIES')
  const lessonText = text.slice(start, end)
  const plan = {
    course: {title: 'קורס 1: התייבשות כרונית', slug: 'chronic-dehydration',
      description: '[ממתין לתבנית מעו"ד]', format: 'document', state: 'draft', interestFormOpen: false},
    lesson: {title: 'מהי התייבשות כרונית', state: 'draft', position: 10, body: richLessonBody(lessonText)},
    lessonText, lessonSha256: sha256(lessonText), sourceSha256: SOURCE_SHA256,
  }
  if (richBodyText(plan.lesson.body) !== cleanSourceText(lessonText)) throw new Error('SOURCE_ROUNDTRIP')
  return plan
}

export function verifyCourse(course, plan) {
  requireSafeId(course?.id)
  for (const [key, value] of Object.entries(plan.course)) {
    if (key === 'slug' && ['chronic-dehydration', 'chronic-dehydration-1'].includes(course[key])) continue
    if (course[key] !== value) throw new Error('COURSE_MISMATCH')
  }
}

export function verifyLesson(lesson, courseId, plan) {
  requireSafeId(lesson?.id)
  const relation = typeof lesson.course === 'object' ? lesson.course?.id : lesson.course
  if (relation !== courseId || lesson.title !== plan.lesson.title || lesson.state !== 'draft' ||
      lesson.position !== 10 || lesson.youtubeUrl || lesson.attachment || lesson.publishAt ||
      ![plan.lesson.body, textBody(plan.lessonText)].some(body => isDeepStrictEqual(body, lesson.body))) throw new Error('LESSON_MISMATCH')
}

function listDocs(result) {
  if (!Array.isArray(result?.docs) || !Number.isSafeInteger(result.totalDocs) || result.totalDocs < 0 ||
      result.hasNextPage || result.docs.length !== result.totalDocs) throw new Error('INVALID_LIST')
  return result.docs
}

export async function importSample(api, plan, {verifyOnly = false} = {}) {
  const matches = await api.get('courses?where[slug][in]=chronic-dehydration,chronic-dehydration-1&depth=0&limit=2')
  if (matches.totalDocs > 1 || matches.hasNextPage) throw new Error('COURSE_COLLISION')
  let course = listDocs(matches)[0]
  let lessons = []
  if (course) {
    verifyCourse(course, plan)
    const result = await api.get(`lessons?where[course][equals]=${course.id}&depth=0&limit=2`)
    if (result.totalDocs > 1 || result.hasNextPage) throw new Error('EXTRA_LESSONS')
    lessons = listDocs(result)
    for (const lesson of lessons) verifyLesson(lesson, course.id, plan)
  }
  if (verifyOnly && (!course || lessons.length !== 1)) throw new Error('INCOMPLETE_SAMPLE')
  let writes = 0
  if (!course) {
    course = await api.post('courses', plan.course)
    verifyCourse(course, plan)
    writes++
  }
  if (!lessons.length) {
    const lesson = await api.post('lessons', {...plan.lesson, course: course.id})
    verifyLesson(lesson, course.id, plan)
    lessons = [lesson]
    writes++
  }
  return {courseId: course.id, lessonId: lessons[0].id, lessonCount: 1, state: 'draft', writes,
    sourceSha256: plan.sourceSha256, lessonSha256: plan.lessonSha256, url: `${ORIGIN}/admin/collections/courses/${course.id}`}
}
