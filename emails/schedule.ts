// Send-window rules shared by the job, the admin and tests. Times are stored in UTC.
export const defaultWindowHours = 12
export type Trigger = 'enrollment' | 'scheduled'
export type Timing = {trigger: Trigger; sendAt: Date | null; sendUntil: Date | null; notBefore: Date | null}

export function windowEnd(timing: Timing) {
  if (timing.sendUntil) return timing.sendUntil
  if (timing.trigger === 'scheduled' && timing.sendAt) return new Date(timing.sendAt.getTime() + defaultWindowHours * 3_600_000)
  return null
}

// Whether a template may send at all right now.
export function isOpen(timing: Timing, now: Date) {
  const end = windowEnd(timing)
  if (end && now >= end) return false
  if (timing.trigger === 'scheduled') return Boolean(timing.sendAt && now >= timing.sendAt)
  return true
}

// Whether one enrollment qualifies. Scheduled emails reach anyone enrolled before the window closes,
// so late enrollees catch up while it is open. Enrollment emails respect notBefore.
export function qualifies(timing: Timing, enrolledAt: Date, now: Date) {
  if (!isOpen(timing, now)) return false
  if (timing.trigger === 'enrollment') return !timing.notBefore || enrolledAt >= timing.notBefore
  return true
}

// Israel standard time (UTC+2) applies throughout December 2026.
export function israelWinter(date: string, time: string) {
  return new Date(`${date}T${time}:00+02:00`)
}
