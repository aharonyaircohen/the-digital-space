type NavUser = { name?: string | null; email?: string | null }

export function displayName({ name, email }: NavUser): string {
  const trimmedName = (name ?? '').trim()
  if (trimmedName) return trimmedName
  const trimmedEmail = (email ?? '').trim()
  const localPart = trimmedEmail.split('@', 1)[0].trim()
  if (localPart) return localPart
  return trimmedEmail
}

export function avatarInitials(user: NavUser): string {
  const name = displayName(user)
  if (!name) return '?'
  return (Array.from(name)[0] ?? '?').toUpperCase()
}

export function isCurrentCourse(pathname: string, courseId: number): boolean {
  const prefix = `/learn/${courseId}`
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function isCurrentCoursesHome(pathname: string): boolean {
  return pathname === '/learn'
}
