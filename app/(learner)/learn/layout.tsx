import type { ReactNode } from 'react'
import { RouteFade } from '../_components/route-fade'

export default function LearnLayout({ children }: { children: ReactNode }) {
  return <RouteFade>{children}</RouteFade>
}
