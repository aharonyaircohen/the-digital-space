import type { Payload } from 'payload'

export const demoVideoTitle = 'קורס וידאו לדוגמה · שלושה שיעורים'
export const demoVideoDescription = 'שלושה סרטוני YouTube ציבוריים לבדיקת נגן הקורס.'
export const youtubeWatch = (id: string) => 'https://www.youtube.com/watch?v=' + id
export const demoVideos = [
  [10, 'פתיחה', 'M7lc1UVf-VE'],
  [20, 'הדגמה', 'UkWd0azv3fQ'],
  [30, 'סיכום', 'aqz-KE-bpKQ'],
] as const

export async function replaceRetiredDemoVideo(payload: Payload, courseId: number) {
  // One atomic compare-and-set: a unique, otherwise pristine staging fixture only.
  // Do not replace an edited URL, position, title, course, rich text or attachment.
  const [position, title, nextVideo] = demoVideos[2]
  const retired = youtubeWatch('D6Ac5JpCHmI')
  const { rowCount } = await payload.db.pool.query(`
    UPDATE lessons AS lesson
    SET youtube_url = $1, updated_at = CURRENT_TIMESTAMP
    WHERE lesson.course_id = $2 AND lesson.position = $3 AND lesson.title = $4
      AND lesson.youtube_url = $5 AND lesson.body IS NULL AND lesson.attachment_id IS NULL
      AND EXISTS (SELECT 1 FROM courses AS course WHERE course.id = $2
        AND course.title = $6 AND course.description = $7
        AND course.format = 'video' AND course.state = 'published')
      AND (SELECT count(*) FROM courses WHERE title = $6) = 1
      AND (SELECT count(*) FROM lessons WHERE course_id = $2 AND title = $4) = 1
  `, [youtubeWatch(nextVideo), courseId, position, title, retired, demoVideoTitle, demoVideoDescription])
  return rowCount === 1
}
