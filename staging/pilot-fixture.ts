import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { S3Client } from '@aws-sdk/client-s3'
import type { Payload } from 'payload'
import { inTransaction } from '../database/transaction'
import { enrollStudent } from '../students/postgres'
import { appEnvironment, readMediaStorage } from './environment'
import { syntheticPdf, textBody } from './bootstrap-synthetic-courses'
import { copyMediaObject } from '../storage/copy-media'
import { r2ClientConfig } from '../storage/s3'

const slug = 'pilot-synthetic-course'
const title = 'קורס פיילוט סינתטי · בדיקת המערכת'
const filename = 'course-hub-pilot-synthetic.pdf'

export async function seedPilotFixture(payload: Payload) {
  if (appEnvironment() === 'production') throw new Error('Pilot fixtures are disabled in production')
  return inTransaction(payload.db.pool, async db => {
    // Serialize fixture creation while the Local API and enrollment service commit their own writes.
    await db.query('SELECT pg_advisory_xact_lock(193410823, 162409900)')
    const {rows: [target]} = await db.query(`
      SELECT current_database() AS name,
        EXISTS(SELECT 1 FROM users WHERE email NOT ILIKE '%@example.invalid'
          AND id IS DISTINCT FROM (SELECT min(id) FROM users WHERE role='admin'))
        OR EXISTS(SELECT 1 FROM courses WHERE slug IS DISTINCT FROM $1) AS occupied
    `, [slug])
    if (target.occupied && process.env.PILOT_SEED_CONFIRM !== target.name) {
      throw new Error('Pilot seed refused: database contains non-pilot records. Set PILOT_SEED_CONFIRM to the connected database name to proceed.')
    }
    const found = (await payload.find({collection:'courses', where:{slug:{equals:slug}}, limit:1})).docs[0]
    if (found && (found.title !== title || found.format !== 'document')) throw new Error('Pilot fixture slug is already in use')
    const course = found ?? await payload.create({collection:'courses', data:{
      slug, title, format:'document', state:'draft', surveyEnabled:true,
      description:'תוכן בדיקה בלבד, ללא מידע אמיתי.',
    }})
    let media = (await payload.find({collection:'media', where:{filename:{equals:filename}}, depth:0, limit:1})).docs[0]
    if (media && media.course !== course.id) throw new Error('Pilot media filename is already in use')
    const storage = readMediaStorage()
    if (!media) {
      media = await payload.create({collection:'media', data:{course:course.id},
        file:{name:filename, data:syntheticPdf, size:syntheticPdf.length, mimetype:'application/pdf'}})
      if (media.filename !== filename) throw new Error('Pilot media filename is already in use')
    } else if (storage.kind === 'disk') {
      await mkdir(storage.directory,{recursive:true,mode:0o700})
      await writeFile(path.join(storage.directory,filename),syntheticPdf,{mode:0o600})
    } else {
      const client = new S3Client(r2ClientConfig(storage))
      try {
        await copyMediaObject(client, {bucket:storage.bucket,key:filename,size:syntheticPdf.length,contentType:'application/pdf'},syntheticPdf)
      } finally { client.destroy() }
    }
    for (const [position, lesson] of [[10,'שיעור היכרות לפיילוט'],[20,'שיעור תרגול לפיילוט']] as const) {
      const matches = await payload.count({collection:'lessons',where:{and:[{course:{equals:course.id}},{title:{equals:lesson}}]}})
      if (!matches.totalDocs) await payload.create({collection:'lessons', data:{
        course:course.id, title:lesson, position, state:'published', body:textBody('תוכן סינתטי לבדיקת הפיילוט.'),
        ...(position === 20 ? {attachment:media.id} : {}),
      }})
    }
    if (course.state !== 'published') await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
    for (const n of [1,2]) {
      await enrollStudent(payload.db.pool, {email:`pilot-learner-${n}@example.invalid`, name:`לומד פיילוט ${n}`,
        courseIds:[course.id],source:'manual'})
    }
    return {courseId:course.id, mediaPath:'/api/media/file/' + encodeURIComponent(filename)}
  })
}
