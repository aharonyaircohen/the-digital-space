import {clientIpFromHeaders} from '../landing/coupon-rate.ts'

// Per-process fixed windows; no bearer secrets become keys. Not a distributed quota.
// 60/client/minute leaves room for initial delivery plus five Grow redeliveries.
export class GrowMakeIngressLimiter {
  private clients = new Map<string, number>()
  private until = 0
  private total = 0
  private readonly clock: () => number
  private readonly limits: {windowMs: number, perClient: number, global: number, maxClients: number}
  constructor(clock = Date.now, limits = {windowMs: 60000, perClient: 60, global: 300, maxClients: 300}) {
    this.clock = clock
    this.limits = limits
  }
  attempt(headers: Headers): number {
    const now = this.clock()
    if (now >= this.until) {
      this.clients.clear()
      this.total = 0
      this.until = now + this.limits.windowMs
    }
    const retry = Math.max(1, Math.ceil((this.until - now) / 1000))
    const key = clientIpFromHeaders(headers)
    const count = this.clients.get(key) ?? 0
    if (this.total >= this.limits.global || count >= this.limits.perClient
      || (!this.clients.has(key) && this.clients.size >= this.limits.maxClients)) return retry
    this.clients.set(key, count + 1)
    this.total++
    return 0
  }
}
export const growMakeIngressLimiter = new GrowMakeIngressLimiter()
