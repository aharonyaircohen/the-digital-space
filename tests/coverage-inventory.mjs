import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const applicationSource = /^(app|auth|collections)\/.*\.tsx?$/

export function classifySources(paths, reportedPaths) {
  const inventory = [...new Set(paths.filter(path => applicationSource.test(path)))].sort()
  if (inventory.length === 0) throw new Error('No application sources in pinned inventory')
  const universe = new Set(inventory)
  const measured = new Set(reportedPaths)
  for (const path of measured) {
    if (!universe.has(path)) throw new Error('Measurement path outside pinned inventory: ' + path)
  }
  return {
    total: inventory.length,
    reportedMeasured: inventory.filter(path => measured.has(path)),
    unmeasured: inventory.filter(path => !measured.has(path)),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [rev, ...reported] = process.argv.slice(2)
  if (!rev || !/^[a-f0-9]{40}$/.test(rev)) throw new Error('Use an exact commit SHA')
  const paths = execFileSync('git', ['ls-tree', '-rz', '--name-only', rev, '--', 'app', 'auth', 'collections'],
    { encoding: 'utf8' }).split('\0')
  // Supply exact file paths from a verified per-file coverage report. This
  // inventory does not itself collect coverage or assert a passing gate.
  process.stdout.write(JSON.stringify({ commit: rev, ...classifySources(paths, reported) }, null, 2) + '\n')
}
