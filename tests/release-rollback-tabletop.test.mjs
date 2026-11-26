import assert from 'node:assert/strict'
import test from 'node:test'

// Recorded historical receipts used only in a local reasoned exercise. No network.
const demo = 'srv-dc3itaq9lscs73b26tl0'
const prior = Object.freeze({
  service: demo, sha: '13bd428e9ddac7e810f43146cfb5b9df4deebf73',
  receipt: 'dep-dc3tjt6i0phs738hi80g',
})
const proposed = Object.freeze({
  service: demo, sha: 'd42200511165b6e4b4b95da7b9779292068a02f9',
  receipt: 'dep-dc3v3jrl550s73fn5250',
})
function plan(state) {
  if (state.service !== demo || state.current !== proposed.sha || state.pending || state.schemaChanged) return 'stop'
  if (!state.severeRegression) return 'retain'
  if (!state.eligiblePrior || !state.authorized) return 'escalate'
  return {action: 'prepare-only', previous: prior.sha, receipt: prior.receipt}
}
const observed = {
  service: demo, current: proposed.sha, pending: false, schemaChanged: false,
  severeRegression: false, eligiblePrior: true, authorized: false,
}
test('historical successful readback retains exact current demo', () => {
  assert.equal(plan(observed), 'retain')
})
test('authorization and exact previous known receipt needed for a hypothetical recovery', () => {
  const regression = {...observed, severeRegression: true}
  assert.equal(plan(regression), 'escalate')
  assert.equal(plan({...regression, authorized: true, eligiblePrior: false}), 'escalate')
  assert.deepEqual(plan({...regression, authorized: true}),
    {action: 'prepare-only', previous: prior.sha, receipt: prior.receipt})
})
test('wrong service, wrong live revision, pending deploy or schema uncertainty stops', () => {
  for (const changed of [{service: 'other'}, {current: prior.sha}, {pending: true}, {schemaChanged: true}]) {
    assert.equal(plan({...observed, ...changed, severeRegression: true, authorized: true}), 'stop')
  }
})
