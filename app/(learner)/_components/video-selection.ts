export function videoSelectionKey(learnerId: number, courseId: number) {
  return `course-hub:video-selection:v1:${learnerId}:${courseId}`
}

export function readVideoSelection(key: string) {
  try {
    const saved = window.localStorage.getItem(key)
    return saved && /^[1-9]\d{0,14}$/.test(saved) ? Number(saved) : null
  } catch {
    return null
  }
}

export function rememberVideoSelection(key: string, lessonId: number) {
  try {
    window.localStorage.setItem(key, String(lessonId))
  } catch {
    // The course remains usable when storage is blocked.
  }
}
