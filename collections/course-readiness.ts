import { youtubeVideoId } from './youtube-url.ts'

type Content = { youtubeUrl?: string | null; body?: {root?: {children?: unknown[]}} | null }
type Format = 'video' | 'document'

/** Publication is a separate authoring action; a draft may be saved without lessons. */
export function needsPublicationCheck(
  operation: 'create' | 'update',
  next: { state?: string; format?: Format } | undefined,
  previous?: { state?: string; format?: Format },
) {
  return (next?.state ?? previous?.state) === 'published'
    && (operation === 'create' || previous?.state !== 'published' || (
      next?.format !== undefined && next.format !== previous?.format
    ))
}

/** Match playable video and validated document lesson semantics, not enrollment. */
export function hasReadyLesson(format: Format, lessons: readonly Content[]) {
  return lessons.some(lesson => format === 'video'
    ? youtubeVideoId(lesson.youtubeUrl) !== null
    : Boolean(lesson.body?.root?.children?.length))
}
