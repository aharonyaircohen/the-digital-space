// Shared by the header, account menu and authenticated home action.
export const learningArea = {href: '/learn', label: 'הקורסים שלי'} as const

export function isSignedInLearner(user?: {role?: string; disabled?: boolean | null} | null) {
  return Boolean(user && user.role === 'learner' && !user.disabled)
}
