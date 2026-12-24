import { youtubeVideoId } from '../../../collections/youtube-url.ts'
import type { Lesson } from '../../../payload-types'

export type LessonTarget = {
  id: number
  title: string
  videoId?: string | null
}

/** The caller supplies the complete, access-filtered sequence in its stored order. */
export function lessonHref(courseId: number, lesson: LessonTarget): string {
  return lesson.videoId && /^[\w-]{11}$/.test(lesson.videoId)
    ? `/learn/${courseId}?lesson=${lesson.id}` : `/learn/${courseId}/${lesson.id}`
}

export function adjacentLessons<T extends LessonTarget>(lessons: readonly T[], currentId: number) {
  const index = lessons.findIndex(lesson => lesson.id === currentId)
  return {
    previous: index > 0 ? lessons[index - 1] : null,
    next: index >= 0 && index + 1 < lessons.length ? lessons[index + 1] : null,
  }
}

type BodyNode = { type?: string; text?: string; children?: BodyNode[] }
function blankParagraph(node: BodyNode): boolean {
  const blank = (child: BodyNode): boolean => {
    if (child.type === 'text') return !child.text?.replace(/[\s\u200B\uFEFF]/gu, '')
    if (child.type === 'linebreak') return true
    return !!child.children && child.children.every(blank)
  }
  return node.type === 'paragraph' && (!node.children || node.children.every(blank))
}

/** Trim only empty edge paragraphs; preserve internal breaks, lists and unknown blocks. */
export function lessonBody(body: Lesson['body'], title?: string): Lesson['body'] | null {
  if (!body?.root?.children?.length) return null
  const children = body.root.children
  let first = 0, last = children.length
  while (first < last && blankParagraph(children[first])) first++
  // Compare rendered heading text, including inline formatting, without editing CMS nodes.
  const text = (node: BodyNode): string => node.text ?? (node.children ?? []).map(text).join('')
  const normalize = (value: string) => value.normalize('NFKC').replace(/[\u200B\u200E\u200F\uFEFF]/gu, '').replace(/\s+/gu, ' ').trim()
  if (title && children[first]?.type === 'heading' && normalize(text(children[first])) === normalize(title)) {
    first++
    while (first < last && blankParagraph(children[first])) first++
  }
  while (last > first && blankParagraph(children[last - 1])) last--
  if (first === last) return null
  return { ...body, root: { ...body.root, children: children.slice(first, last) } }
}

/** Both route owners share eligibility and send only outline metadata to the client. */
export function lessonOutline(lessons: readonly {
  id: number; title: string; youtubeUrl?: string | null; body?: Lesson['body']
  durationSeconds?: number | null; publishAt?: string | null; createdAt?: string | null
}[], videoCourse: boolean) {
  return lessons.flatMap(lesson => {
    const videoId = videoCourse ? youtubeVideoId(lesson.youtubeUrl) : null
    return !videoCourse || videoId || lesson.body?.root?.children?.length ? [{
      id: lesson.id, title: lesson.title, videoId,
      durationSeconds: lesson.durationSeconds, publishAt: lesson.publishAt, createdAt: lesson.createdAt,
    }] : []
  })
}
