'use client'

import { useSyncExternalStore } from 'react'

export const subscribeToHydration = () => () => {}

export function useHydrated() {
  // Match the server markup and enable interactive controls after hydration.
  return useSyncExternalStore(subscribeToHydration, () => true, () => false)
}
