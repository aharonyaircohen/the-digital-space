/**
 * Pure lesson publication rule shared by the CMS hook and offline tests.
 * A published video-course lesson normally needs a playable HTTPS video. The
 * approved full course has one written-only closing unit, so a lesson with no
 * video URL at all is valid when it carries rich-text content. An invalid
 * non-empty URL is never accepted, and document courses still require text.
 */
/**
 * @param {'video' | 'document'} courseFormat
 * @param {{videoId?: string | null, hasVideoUrl?: boolean, hasText?: boolean}} content
 */
export function lessonValidationErrors(courseFormat, {videoId = null, hasVideoUrl = false, hasText = false} = {}) {
  return {
    invalidVideo: (hasVideoUrl && !videoId) || (courseFormat === 'video' && !videoId && !hasText),
    missingText: courseFormat !== 'video' && !hasText,
  }
}
