// Shared with disposable local integration tests. The hosted entry retains its own Render gate.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { S3Client } from '@aws-sdk/client-s3'
import { createLocalReq, type Payload } from 'payload'
import { appEnvironment, readMediaStorage } from './environment'
import { copyMediaObject } from '../storage/copy-media'
import { r2ClientConfig } from '../storage/s3'
import { demoVideoDescription, demoVideos, demoVideoTitle, replaceRetiredDemoVideo, youtubeWatch } from './video-fixtures'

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
export const syntheticPdf = Buffer.concat([pdf, Buffer.from(
  'xref\n0 4\n0000000000 65535 f \n' + offsets.join('') +
  'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n'
)])

export function textBody(text: string) {
  return {root: {type: 'root', direction: null, indent: 0, version: 1, format: '' as const, children: [{
    type: 'paragraph', version: 1, indent: 0, direction: 'rtl' as const, format: '',
    children: [{type: 'text', version: 1, detail: 0, format: 0, mode: 'normal', style: '', text}],
  }]}}
}

export async function bootstrapSyntheticCourses(payload: Payload, learnerId: number, mediaDir: string) {
  if (appEnvironment() === 'production') throw new Error('Synthetic fixtures are disabled in production')
  const storage = readMediaStorage()
  const tx = await payload.db.beginTransaction()
  if (tx === null) throw new Error('Staging fixtures require a database transaction')
  let videoCourseId: number
  try {
    const req = await createLocalReq({req: {transactionID: tx}}, payload)
    let course = (await payload.find({req, collection: 'courses', where: {title: {equals: title}}, limit: 1})).docs[0]
    const createDocument = !course
    course ??= await payload.create({req, collection: 'courses', data: {
      title, state: 'draft', format: 'document', description: 'תוכן סינתטי לבדיקת מערכת בלבד. לא תוכן קורס אמיתי.',
    }})
    if (storage.kind === 'disk') await mkdir(mediaDir, {recursive: true, mode: 0o700})
    let media = (await payload.find({req, collection: 'media', where: {and: [
      {filename: {equals: filename}}, {course: {equals: course.id}},
    ]}, limit: 1})).docs[0]
    if (media) {
      if (storage.kind === 'disk') {
        await writeFile(path.join(mediaDir, filename), syntheticPdf, {mode: 0o600})
      } else {
        const client = new S3Client(r2ClientConfig(storage))
        try {
          await copyMediaObject(client, {
            bucket: storage.bucket, key: filename, size: syntheticPdf.length, contentType: 'application/pdf',
          }, syntheticPdf)
        } finally {
          client.destroy()
        }
      }
    } else {
      media = await payload.create({req, collection: 'media', data: {course: course.id},
        file: {name: filename, data: syntheticPdf, size: syntheticPdf.length, mimetype: 'application/pdf'},
      })
      if (media.filename !== filename) throw new Error('Unexpected synthetic fixture filename')
    }
    for (const [position, lessonTitle, body] of [
      [10, 'פתיחת הפרק', 'טקסט בדיקה סינתטי לשיעור הראשון.'],
      [20, 'תרגול קצר', 'טקסט בדיקה סינתטי וקובץ PDF לדוגמה.'],
      [30, 'סיכום הפרק', 'טקסט בדיקה סינתטי לשיעור השלישי.'],
    ] as const) {
      const existing = await payload.find({req, collection: 'lessons', where: {and: [
        {course: {equals: course.id}}, {title: {equals: lessonTitle}},
      ]}, limit: 1})
      if (!existing.totalDocs) await payload.create({req, collection: 'lessons', data: {
        course: course.id, title: lessonTitle, position, state: 'published', body: textBody(body),
        ...(position === 20 ? {attachment: media.id} : {}),
      }})
    }
    let videoCourse = (await payload.find({req, collection: 'courses',
      where: {title: {equals: demoVideoTitle}}, limit: 1})).docs[0]
    const createVideo = !videoCourse
    videoCourse ??= await payload.create({req, collection: 'courses', data: {
      title: demoVideoTitle, state: 'draft', format: 'video', description: demoVideoDescription,
    }})
    if (videoCourse.format !== 'video') throw new Error('Unexpected format for the reserved video fixture')
    for (const [position, lessonTitle, videoId] of demoVideos) {
      const existing = await payload.find({req, collection: 'lessons', where: {and: [
        {course: {equals: videoCourse.id}}, {title: {equals: lessonTitle}},
      ]}, limit: 1})
      if (!existing.totalDocs) await payload.create({req, collection: 'lessons', data: {
        course: videoCourse.id, title: lessonTitle, position, state: 'published', youtubeUrl: youtubeWatch(videoId),
      }})
    }
    if (createDocument) await payload.update({req, collection: 'courses', id: course.id, data: {state: 'published'}})
    if (createVideo) await payload.update({req, collection: 'courses', id: videoCourse.id, data: {state: 'published'}})
    for (const fixture of [course, videoCourse]) {
      const enrolled = await payload.find({req, collection: 'enrollments', where: {and: [
        {course: {equals: fixture.id}}, {user: {equals: learnerId}},
      ]}, limit: 1})
      if (!enrolled.totalDocs) await payload.create({req, collection: 'enrollments', data: {course: fixture.id, user: learnerId}})
    }
    videoCourseId = videoCourse.id
    await payload.db.commitTransaction(tx)
  } catch (error) {
    await payload.db.rollbackTransaction(tx)
    throw error
  }
  if (await replaceRetiredDemoVideo(payload, videoCourseId)) {
    console.log('Staging bootstrap: replaced the retired synthetic video.')
  }
}
