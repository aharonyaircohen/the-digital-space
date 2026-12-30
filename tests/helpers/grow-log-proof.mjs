import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'

export function assertGrowReceiptLogs(log) {
  // New courses reject uncorrelated paid receipts; the HTTP smoke also retries it.
  for (const result of ['needs_review', 'duplicate']) {
    assert.ok(log.includes('"event":"grow_webhook_' + result + '"'),
      'Missing Grow structured ' + result + ' receipt log')
  }
  assert.doesNotMatch(log, /\/api\/webhooks\/grow(?:-make)?\/[a-f0-9]{64}|grow-route-fixture|grow-private-fixture/,
    'Grow token or fixture payload appeared in app logs')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assertGrowReceiptLogs(await readFile(process.argv[2], 'utf8'))
}
