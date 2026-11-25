// Runs before binding the public listener. Test identities and authored content only.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { getPayload, type Payload } from 'payload'
import config from '../payload.config'
import { isRenderStaging } from './environment'

const ownerEmail = 'demo-admin@example.invalid'
const learnerEmail = 'demo-viewer@example.invalid'
const title = 'קורס הדגמה פרטי · שלושה שיעורים'
const filename = 'course-hub-preview-synthetic.pdf'
const pdf = Buffer.from([
  '%PDF-1.4',
  '1 0 obj', '<< /Type /Catalog /Pages 2 0 R >>', 'endobj',
  '2 0 obj', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>', 'endobj',
  '3 0 obj', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 60] >>', 'endobj',
].join('\n') + '\n')
const beforeXref = pdf.toString('ascii')
const offsets = ['1 0 obj', '2 0 obj', '3 0 obj'].map((line) =>
  String(beforeXref.indexOf(line)).padStart(10, '0') + ' 00000 n \n')
const pdfBytes = Buffer.concat([pdf, Buffer.from(
  'xref\n0 4\n0000000000 65535 f \n' + offsets.join('') +
  'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n'
)])

function password(name: string) {
  const value = process.env[name]
  if (!value || !/^[a-f0-9]{48,}$/i.test(value)) {
    throw new Error(name + ' must be a separately generated 48+ character hexadecimal secret')
  }
  return value
}

function textBody(text: string) {
  return {root: {type: 'root', direction: null, indent: 0, version: 1, format: '' as const, children: [{
    type: 'paragraph', version: 1, indent: 0, direction: 'rtl' as const, format: '',
    children: [{type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text}],
  }]}}
}

async function ensureUser(payload: Payload, email: string, role: 'admin' | 'learner', password: string) {
  const found = (await payload.find({collection: 'users', where: {email: {equals: email}}, limit: 1})).docs[0]
  if (found) {
    if (found.role !== role) throw new Error('Refusing to change an unexpected staging account role')
    return found
  }
  if (role === 'admin' && (await payload.count({collection: 'users'})).totalDocs !== 0) {
    throw new Error('Refusing to add a bootstrap admin to a non-empty unrecognized database')
  }
  return payload.create({collection: 'users', data: {email, role, password}, overrideAccess: true})
}

let payload: Payload | undefined
try {
  if (!isRenderStaging()) throw new Error('This bootstrap is for explicit Render staging only')
  const adminPassword = password('STAGING_ADMIN_PASSWORD')
  const viewerPassword = password('STAGING_VIEWER_PASSWORD')
  if (adminPassword === viewerPassword) throw new Error('Admin and viewer credentials must differ')
  payload = await getPayload({config})
  await ensureUser(payload, ownerEmail, 'admin', adminPassword)
  const learner = await ensureUser(payload, learnerEmail, 'learner', viewerPassword)
  let course = (await payload.find({collection: 'courses', where: {title: {equals: title}}, limit: 1})).docs[0]
  course ??= await payload.create({collection: 'courses', data: {
    title, state: 'published', format: 'document', description: 'תוכן סינתטי לבדיקת מערכת בלבד. לא תוכן קורס אמיתי.',
  }})
  const mediaDir = process.env.PAYLOAD_MEDIA_DIR as string
  await mkdir(mediaDir, {recursive: true, mode: 0o700})
  let media = (await payload.find({collection: 'media', where: {and: [
    {filename: {equals: filename}}, {course: {equals: course.id}},
  ]}, limit: 1})).docs[0]
  if (media) {
    await writeFile(path.join(mediaDir, filename), pdfBytes, {mode: 0o600})
  } else {
    media = await payload.create({collection: 'media', data: {course: course.id},
      file: {name: filename, data: pdfBytes, size: pdfBytes.length, mimetype: 'application/pdf'},
    })
    if (media.filename !== filename) throw new Error('Unexpected synthetic fixture filename')
  }
  for (const [position, lessonTitle, body] of [
    [10, 'פתיחת הפרק', 'טקסט בדיקה סינתטי לשיעור הראשון.'],
    [20, 'תרגול קצר', 'טקסט בדיקה סינתטי וקובץ PDF לדוגמה.'],
    [30, 'סיכום הפרק', 'טקסט בדיקה סינתטי לשיעור השלישי.'],
  ] as const) {
    const existing = await payload.find({collection: 'lessons', where: {and: [
      {course: {equals: course.id}}, {title: {equals: lessonTitle}},
    ]}, limit: 1})
    if (!existing.totalDocs) await payload.create({collection: 'lessons', data: {
      course: course.id, title: lessonTitle, position, body: textBody(body),
      ...(position === 20 ? {attachment: media.id} : {}),
    }})
  }
  const videoTitle = 'קורס וידאו לדוגמה · שלושה שיעורים'
  let videoCourse = (await payload.find({collection: 'courses',
    where: {title: {equals: videoTitle}}, limit: 1})).docs[0]
  videoCourse ??= await payload.create({collection: 'courses', data: {
    title: videoTitle, state: 'published', format: 'video', description: 'שלושה סרטוני YouTube ציבוריים לבדיקת נגן הקורס.',
  }})
  if (videoCourse.format !== 'video') throw new Error('Unexpected format for the reserved video fixture')
  // Public embeds listed by the YouTube IFrame API docs and YouTube Help.
  for (const [position, lessonTitle, videoId] of [
    [10, 'פתיחה', 'M7lc1UVf-VE'],
    [20, 'הדגמה', 'UkWd0azv3fQ'],
    [30, 'סיכום', 'D6Ac5JpCHmI'],
  ] as const) {
    const existing = await payload.find({collection: 'lessons', where: {and: [
      {course: {equals: videoCourse.id}}, {title: {equals: lessonTitle}},
    ]}, limit: 1})
    if (!existing.totalDocs) await payload.create({collection: 'lessons', data: {
      course: videoCourse.id, title: lessonTitle, position, youtubeUrl: 'https://www.youtube.com/watch?v=' + videoId,
    }})
  }
  for (const fixture of [course, videoCourse]) {
    const enrolled = await payload.find({collection: 'enrollments', where: {and: [
      {course: {equals: fixture.id}}, {user: {equals: learner.id}},
    ]}, limit: 1})
    if (!enrolled.totalDocs) await payload.create({collection: 'enrollments', data: {course: fixture.id, user: learner.id}})
  }
  console.log('Staging bootstrap ready: synthetic document and video courses and pre-created roles.')
} catch (error) {
  console.error('Staging bootstrap failed; HTTP listener will not start.', error instanceof Error ? error.name : 'Error')
  process.exitCode = 1
} finally {
  if (payload) await payload.destroy()
}
