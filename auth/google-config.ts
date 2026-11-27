export type GoogleConfig = { origin: string; clientID: string; allowlist: Set<string>; generation: string }
export function googlePilot(): GoogleConfig | null {
  if (process.env.GOOGLE_LEARNER_PILOT !== '1' || process.env.RENDER !== 'true' || process.env.PAYLOAD_RENDER_STAGING !== '1') return null
  const host = process.env.RENDER_EXTERNAL_HOSTNAME
  const clientID = process.env.GOOGLE_CLIENT_ID
  if (host !== 'tdspace.onrender.com' || process.env.RENDER_SERVICE_ID !== 'srv-dc3itaq9lscs73b26tl0' || !clientID || !/^[0-9]+-[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(clientID)) return null
  const allowlist = new Set((process.env.GOOGLE_PILOT_TESTERS || '').split(',').map(s => s.trim().toLowerCase()).filter(s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)))
  const generation = process.env.GOOGLE_PILOT_SESSION_GENERATION
  if (!allowlist.size || !generation || !/^[A-Za-z0-9_-]{16,64}$/.test(generation)) return null
  return { origin: 'https://' + host, clientID, allowlist, generation }
}

export function learnerReturn(input: unknown) {
  if (typeof input === 'string' && !/[\r\n]/.test(input)) {
    const courseSpace = /^\/c\/([1-9]\d{0,9})(?:\/([1-9]\d{0,9}))?$/.exec(input)
    if (courseSpace?.[0] === input && [courseSpace[1], courseSpace[2]].every(id => id === undefined || Number(id) <= 2147483647)) return input
  }
  return typeof input === 'string' && /^\/learn(?:\/[1-9]\d{0,14}(?:\/[1-9]\d{0,14})?)?$/.test(input) && !/[\r\n]/.test(input) ? input : '/learn'
}
