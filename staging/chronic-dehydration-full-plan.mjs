import {isDeepStrictEqual} from 'node:util'
import {APPROVED_DISCLAIMER, PREVIOUS_INTRO_BODY_HASHES, canonicalBodyJSON} from './chronic-dehydration-disclaimer.mjs'
import {richLessonBody, richBodyText, cleanSourceText, normalizeDashes} from './chronic-dehydration-rich-text.mjs'
import {requireSafeId, sha256, textBody} from './chronic-dehydration-plan.mjs'

// Chief/Aharon approved full course. develop/staging only. This module is pure:
// every write goes through an injected, tightly scoped API in the importer.
export const ORIGIN = 'https://course-hub-private-preview.onrender.com'
export const COURSE_ID = 4
export const LEGACY_LESSON_ID = 10
export const LEGACY_LESSON_TITLE = 'מהי התייבשות כרונית'
export const RETIRED_VIDEO_ID = 'uNq_34RJTVA'
export const COURSE = Object.freeze({
  title: 'קורס 1: התייבשות כרונית',
  slug: 'chronic-dehydration',
  description: '[ממתין לתבנית מעו"ד]',
  format: 'video',
  state: 'draft',
  interestFormOpen: false,
})
// Video #1 combines approved files 01 and 02; #10 is written-only.
export const VIDEO_IDS = Object.freeze([
  'LXJ6AgNIQP4', '52UoYMGZsbA', 'cN4LXpX7xXY', 'f0HgEA8nhB8', 'Gk-D1PZQaAg',
  't1B5vVyOeZw', 'Elx6XhjDqFk', 'AWEpl6fwoU8', 'PN8Bvf1WhKk',
])
export const UNITS = Object.freeze([
  {key: '00', title: 'הקדמה לקורס | התייבשות כרונית #0', files: ['00-intro.md'], videoIndex: 0, position: 5, legacyId: null},
  {key: '01', title: 'מהי התייבשות כרונית - ומאיפה בכלל נולד המושג הזה? | התייבשות כרונית #1', files: ['01-what-is-chronic-dehydration.md', '02-how-the-term-was-born.md'], videoIndex: 1, position: 10, legacyId: LEGACY_LESSON_ID},
  {key: '03', title: 'צמא שקט - למה אנחנו לא מרגישים שהגוף מבקש מים? | התייבשות כרונית #2', files: ['03-quiet-thirst.md'], videoIndex: 2, position: 20, legacyId: null},
  {key: '04', title: 'כמה מעט חסר - מה קורה בגוף כבר באובדן של 1-2% נוזלים? | התייבשות כרונית #3', files: ['04-body-when-water-is-low.md'], videoIndex: 3, position: 30, legacyId: null},
  {key: '05', title: 'מים בגוף ובתא - האם אנחנו מזדקנים, או פשוט מתייבשים? | התייבשות כרונית #4', files: ['05-water-in-body-and-cell.md'], videoIndex: 4, position: 40, legacyId: null},
  {key: '06', title: 'התייבשות תוך-תאית - כשהגוף מלא נוזלים והתא עדיין צמא | התייבשות כרונית #5', files: ['06-intracellular-dehydration.md'], videoIndex: 5, position: 50, legacyId: null},
  {key: '07', title: 'סימנים וקשרים בגוף ובנפש - כשהצמא מתחפש למשהו אחר | התייבשות כרונית #6', files: ['07-signs-in-body-and-mind.md'], videoIndex: 6, position: 60, legacyId: null},
  {key: '08', title: 'גוף רווי - ההבדל בין לשתות מים לבין לספוג אותם | התייבשות כרונית #7', files: ['08-saturated-body.md'], videoIndex: 7, position: 70, legacyId: null},
  {key: '09', title: 'יציאה ממצב כרוני - אפשר לעשות שינוי | התייבשות כרונית #8', files: ['09-leaving-chronic-state.md'], videoIndex: 8, position: 80, legacyId: null},
  {key: '10', title: 'לקריאה ולצפייה נוספת', files: ['10-further-reading.md'], videoIndex: null, position: 100, legacyId: null},
])
export const FIXTURE_FILES = Object.freeze(UNITS.flatMap(unit => unit.files))
export const AUTHORITATIVE_TITLES = Object.freeze(UNITS.map(unit => unit.title))

export function makeFullCoursePlan(fixtures, legacy = null) {
  if (!fixtures || typeof fixtures !== 'object') throw new Error('FIXTURES_REQUIRED')
  const units = UNITS.map((definition, index) => {
    const pieces = definition.files.map(name => {
      const value = fixtures[name]
      if (typeof value !== 'string' || !value.trim()) throw new Error('MISSING_FIXTURE')
      return normalizeDashes(value)
    })
    const source = pieces.join('\n')
    const body = richLessonBody(source, {extended: true})
    const canonical = cleanSourceText(source)
    if (richBodyText(body) !== canonical) throw new Error('SOURCE_ROUNDTRIP')
    return {
      ...definition, index,
      youtubeUrl: definition.videoIndex === null ? null : `https://youtu.be/${VIDEO_IDS[definition.videoIndex]}`,
      source, canonical, body, sourceSha256: sha256(source),
    }
  })
  const plan = {course: COURSE, courseId: COURSE_ID, units, legacy,
    sourceSha256: sha256(units.map(unit => unit.source).join('\n'))}
  assertPlanSanity(plan)
  return plan
}

export function assertPlanSanity(plan) {
  const units = plan?.units
  if (!Array.isArray(units) || units.length !== 10) throw new Error('UNIT_COUNT')
  const videoIds = units.filter(unit => unit.youtubeUrl).map(unit => unit.youtubeUrl)
  if (videoIds.length !== 9 || new Set(videoIds).size !== 9) throw new Error('VIDEO_MAP')
  if (videoIds.some(url => url.includes(RETIRED_VIDEO_ID))) throw new Error('RETIRED_VIDEO')
  if (units.some((unit, index) => unit.youtubeUrl !== (index < 9 ? `https://youtu.be/${VIDEO_IDS[index]}` : null))) throw new Error('VIDEO_MAP')
  if (units.some(unit => /[\u2013\u2014]/u.test(unit.title + unit.source))) throw new Error('LONG_DASH')
  if (units.filter(unit => !unit.youtubeUrl).length !== 1 || units[9].youtubeUrl) throw new Error('WRITTEN_FINAL')
  if (!isDeepStrictEqual(units.map(unit => unit.title), [...AUTHORITATIVE_TITLES])) throw new Error('TITLE_MISMATCH')
  if (new Set(units.map(unit => unit.position)).size !== units.length) throw new Error('POSITION_COLLISION')
  const files = units.flatMap(unit => unit.files)
  if (files.length !== FIXTURE_FILES.length || !isDeepStrictEqual([...files].sort(), [...FIXTURE_FILES].sort())) {
    throw new Error('FIXTURE_COVERAGE')
  }
  if (!units[0].source.includes(APPROVED_DISCLAIMER)) throw new Error('APPROVED_DISCLAIMER_MISSING')
  if (units.some(unit => /PLACEHOLDER/i.test(unit.source + JSON.stringify(unit.body)))) throw new Error('LESSON_PLACEHOLDER')
  if (units.some(unit => !unit.canonical || !unit.body?.root?.children?.length)) throw new Error('EMPTY_UNIT')
  return plan
}

function listDocs(result) {
  if (!Array.isArray(result?.docs) || !Number.isSafeInteger(result.totalDocs) || result.totalDocs < 0 ||
      result.hasNextPage || result.docs.length !== result.totalDocs) throw new Error('INVALID_LIST')
  return result.docs
}

function acceptedBodies(unit, plan) {
  const bodies = [unit.body, textBody(unit.source)]
  if (unit.legacyId === LEGACY_LESSON_ID && plan.legacy) bodies.push(plan.legacy.body, plan.legacy.textBody)
  return bodies.filter(Boolean)
}

export function verifyCourse(course, plan, {state = 'draft', format = COURSE.format} = {}) {
  requireSafeId(course?.id)
  if (course.id !== plan.courseId) throw new Error('COURSE_ID_COLLISION')
  for (const [key, value] of Object.entries(plan.course)) {
    const expected = key === 'state' ? state : key === 'format' ? format : value
    if (course[key] !== expected) throw new Error('COURSE_MISMATCH')
  }
  return course
}

export function verifyLesson(lesson, courseId, unit, plan, {state = 'draft', bodies} = {}) {
  requireSafeId(lesson?.id)
  const relation = typeof lesson.course === 'object' ? lesson.course?.id : lesson.course
  if (relation !== courseId || lesson.title !== unit.title || lesson.position !== unit.position ||
      lesson.state !== state || lesson.attachment || lesson.publishAt || lesson.archivedAt) throw new Error('LESSON_MISMATCH')
  const video = lesson.youtubeUrl || null
  if (video !== unit.youtubeUrl) throw new Error('LESSON_VIDEO_MISMATCH')
  if (!(bodies ?? acceptedBodies(unit, plan)).some(body => isDeepStrictEqual(body, lesson.body))) {
    throw new Error('LESSON_BODY_MISMATCH')
  }
  return lesson
}

// Idempotent guarded upgrade of the existing sample. Never creates a second
// course, never deletes, never overwrites an unexpected lesson or video.
export async function importFullCourse(api, plan, {verifyOnly = false, publish = false} = {}) {
  assertPlanSanity(plan)
  if (verifyOnly && publish) throw new Error('VERIFY_CANNOT_PUBLISH')
  const match = await api.get('courses?where[slug][in]=chronic-dehydration,chronic-dehydration-1&depth=0&limit=2')
  if (match.totalDocs > 1 || match.hasNextPage) throw new Error('COURSE_COLLISION')
  const course = listDocs(match)[0]
  if (!course) throw new Error('COURSE_MISSING')
  if (course.archivedAt || (course.catalog?.display && course.catalog.display !== 'hidden')) throw new Error('COURSE_COLLISION')
  const initialState = course.state
  if (!['draft', 'published'].includes(initialState)) throw new Error('COURSE_STATE_COLLISION')
  requireSafeId(course.id)
  if (course.id !== plan.courseId) throw new Error('COURSE_ID_COLLISION')
  for (const [key, value] of Object.entries(plan.course)) {
    if (key === 'state' || key === 'format') continue
    if (key === 'slug' && ['chronic-dehydration', 'chronic-dehydration-1'].includes(course[key])) continue
    if (course[key] !== value) throw new Error('COURSE_MISMATCH')
  }
  if (!['document', 'video'].includes(course.format)) throw new Error('COURSE_FORMAT_COLLISION')

  const found = listDocs(await api.get(`lessons?where[course][equals]=${course.id}&depth=0&limit=50`))
  if (found.length > plan.units.length) throw new Error('EXTRA_LESSONS')
  const byId = new Map(plan.units.filter(unit => unit.legacyId !== null).map(unit => [unit.legacyId, unit]))
  const byPosition = new Map(plan.units.map(unit => [unit.position, unit]))
  const byTitle = new Map(plan.units.map(unit => [unit.title, unit]))
  const existing = new Map()
  const seenUnits = new Set()
  for (const lesson of found) {
    requireSafeId(lesson.id)
    const unit = byId.get(lesson.id) ?? byPosition.get(lesson.position) ?? byTitle.get(lesson.title)
    if (!unit || existing.has(lesson.id) || seenUnits.has(unit.key)) throw new Error('LESSON_COLLISION')
    const relation = typeof lesson.course === 'object' ? lesson.course?.id : lesson.course
    if (relation !== course.id) throw new Error('LESSON_COURSE_COLLISION')
    const legacyTitle = lesson.id === LEGACY_LESSON_ID && lesson.title === LEGACY_LESSON_TITLE
    if ((!legacyTitle && lesson.title !== unit.title) || lesson.position !== unit.position ||
        lesson.attachment || lesson.publishAt || lesson.archivedAt) throw new Error('LESSON_COLLISION')
    if (legacyTitle && (lesson.state !== 'draft' || lesson.youtubeUrl ||
        ![plan.legacy?.body, plan.legacy?.textBody].some(body => isDeepStrictEqual(body, lesson.body)))) {
      throw new Error('LEGACY_LESSON_COLLISION')
    }
    if (!['draft', 'published'].includes(lesson.state)) throw new Error('LESSON_STATE_COLLISION')
    const video = lesson.youtubeUrl || null
    if (video && video !== unit.youtubeUrl) throw new Error('LESSON_VIDEO_COLLISION')
    const approvedPreviousIntro = unit.index === 0 &&
      PREVIOUS_INTRO_BODY_HASHES.includes(sha256(canonicalBodyJSON(lesson.body)))
    if (!approvedPreviousIntro && !acceptedBodies(unit, plan).some(body => isDeepStrictEqual(body, lesson.body))) {
      throw new Error('LESSON_BODY_COLLISION')
    }
    seenUnits.add(unit.key)
    existing.set(lesson.id, {unit, lesson})
  }
  if (course.format === 'document' && (initialState !== 'draft' || found.length !== 1 ||
      found[0]?.id !== LEGACY_LESSON_ID || found[0]?.youtubeUrl)) throw new Error('COURSE_FORMAT_COLLISION')
  if (!existing.has(LEGACY_LESSON_ID)) throw new Error('LEGACY_LESSON_MISSING')
  if (verifyOnly && existing.size !== plan.units.length) throw new Error('INCOMPLETE_COURSE')
  const missing = plan.units.filter(unit => ![...existing.values()].some(item => item.unit === unit))
  if (missing.length && missing.some(unit => unit.legacyId !== null)) throw new Error('LEGACY_LESSON_MISSING')

  let writes = 0
  if (course.format !== COURSE.format) {
    if (verifyOnly) throw new Error('INCOMPLETE_COURSE')
    const updated = await api.patch(`courses/${course.id}`, {format: COURSE.format})
    verifyCourse(updated, plan, {state: course.state, format: COURSE.format})
    writes++
  }
  for (const unit of plan.units) {
    const item = [...existing.values()].find(value => value.unit === unit)
    const patch = {}
    if (!item) {
      if (verifyOnly) throw new Error('INCOMPLETE_COURSE')
      const created = await api.post('lessons', {title: unit.title, state: 'draft', position: unit.position,
        youtubeUrl: unit.youtubeUrl, body: unit.body, course: course.id})
      verifyLesson(created, course.id, unit, plan)
      existing.set(created.id, {unit, lesson: created})
      writes++
      continue
    }
    if (item.lesson.title !== unit.title) patch.title = unit.title
    if (!isDeepStrictEqual(item.lesson.body, unit.body)) {
      if (verifyOnly) throw new Error('INCOMPLETE_COURSE')
      patch.body = unit.body
    }
    if ((item.lesson.youtubeUrl || null) !== unit.youtubeUrl) patch.youtubeUrl = unit.youtubeUrl
    if (Object.keys(patch).length) {
      if (verifyOnly) throw new Error('INCOMPLETE_COURSE')
      const updated = await api.patch(`lessons/${item.lesson.id}`, patch)
      verifyLesson(updated, course.id, unit, plan, {state: item.lesson.state})
      item.lesson = updated
      writes++
    }
  }
  const finalCourse = await api.get(`courses/${course.id}?depth=0`)
  const finalLessons = listDocs(await api.get(`lessons?where[course][equals]=${course.id}&depth=0&limit=50`))
  if (publish) {
    for (const lesson of finalLessons.filter(item => item.state === 'draft')) {
      const unit = [...existing.values()].find(value => value.lesson.id === lesson.id)?.unit
      if (!unit) throw new Error('LESSON_COLLISION')
      const updated = await api.patch(`lessons/${lesson.id}`, {state: 'published'})
      verifyLesson(updated, course.id, unit, plan, {state: 'published'})
      writes++
    }
    // Payload requires a published ready lesson before publishing its course.
    if (finalCourse.state === 'draft') {
      const updated = await api.patch(`courses/${course.id}`, {state: 'published'})
      verifyCourse(updated, plan, {state: 'published'})
      writes++
    }
  }
  const confirmedCourse = await api.get(`courses/${course.id}?depth=0`)
  const confirmedLessons = listDocs(await api.get(`lessons?where[course][equals]=${course.id}&depth=0&limit=50`))
  verifyCourse(confirmedCourse, plan, {state: publish ? 'published' : initialState})
  if (confirmedLessons.length !== plan.units.length) throw new Error('LESSON_COUNT')
  for (const lesson of confirmedLessons) {
    const unit = [...existing.values()].find(value => value.lesson.id === lesson.id)?.unit
    if (!unit) throw new Error('LESSON_COLLISION')
    verifyLesson(lesson, course.id, unit, plan, {state: lesson.state})
  }
  return {
    courseId: course.id, lessonIds: confirmedLessons.map(lesson => lesson.id).sort((a, b) => a - b),
    lessonCount: confirmedLessons.length, writes, state: confirmedCourse.state,
    sourceSha256: plan.sourceSha256,
    url: `${ORIGIN}/admin/collections/courses/${course.id}`,
  }
}

export {sha256, textBody}
