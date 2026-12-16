import {execFileSync} from 'node:child_process'

// Only a full commit ID may become public. Never expose arbitrary environment text.
export function resolveBuildSha(env = process.env, gitSha = () => execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'],
}).trim()): string {
  const valid = (value: string | undefined) => typeof value === 'string' && value.length === 40 && /^[a-f0-9]{40}$/i.test(value)
  if (valid(env.RENDER_GIT_COMMIT)) return env.RENDER_GIT_COMMIT!.toLowerCase()
  const sha = gitSha()
  if (!valid(sha)) throw new Error('Build requires a full git commit SHA')
  return sha.toLowerCase()
}
