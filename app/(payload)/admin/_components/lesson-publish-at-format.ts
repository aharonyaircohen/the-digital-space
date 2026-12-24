const scheduled = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem',
})

export function formatLessonPublishAt(value: string | Date) {
  const at = value instanceof Date ? value : new Date(value)
  return `Available on ${scheduled.format(at)} (Israel time)`
}
