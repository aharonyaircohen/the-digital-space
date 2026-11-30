const scheduled = new Intl.DateTimeFormat('he-IL', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem',
})

export function formatLessonPublishAt(value: string | Date) {
  const at = value instanceof Date ? value : new Date(value)
  return `יפורסם ב-${scheduled.format(at)} שעון ישראל`
}
