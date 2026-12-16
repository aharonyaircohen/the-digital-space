import assert from 'node:assert/strict'
import test from 'node:test'
import { googleLearnerStrategy } from '../auth/google-store.ts'
import { googleSessionCookie, opaque } from '../auth/google-tokens.ts'
import { accountCopy } from '../app/(learner)/_components/account-copy.ts'
import { handleAccountNameUpdate } from '../auth/account-name.ts'

const originalEnv = {
  APP_ENV: process.env.APP_ENV,
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  SERVER_URL: process.env.SERVER_URL,
}

function fakePayload(name) {
  const finds = []
  return {
    config: { serverURL: 'https://app.example.invalid', cookiePrefix: 'payload' },
    db: {
      pool: {
        async query() {
          return { rows: [{ user_id: 7 }], rowCount: 1 }
        },
      },
    },
    async find(options) {
      finds.push(options)
      return {
        docs: [{
          id: 7, name, email: 'learner@example.invalid', role: 'learner',
          disabled: false, testUser: true,
        }],
      }
    },
    finds,
  }
}

function authHeaders() {
  return new Headers({ cookie: `${googleSessionCookie}=${opaque()}` })
}

test('the Google auth strategy projects the stored name and reflects a later change', async () => {
  process.env.APP_ENV = 'production'
  process.env.GOOGLE_CLIENT_ID = 'test-client'
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret'
  process.env.SERVER_URL = 'https://app.example.invalid'
  try {
    const first = fakePayload('שם מקורי')
    const initial = await googleLearnerStrategy.authenticate({ headers: authHeaders(), payload: first })
    assert.equal(initial.user?.id, 7)
    assert.equal(initial.user?.name, 'שם מקורי', 'Google learners must get their stored name from auth')
    assert.equal(first.finds[0].select?.name, true, 'the auth query must project name')
    assert.equal(first.finds[0].select?.email, true)
    assert.equal(first.finds[0].overrideAccess, true)

    // A subsequent auth with the changed stored value must return fresh data.
    const after = fakePayload('שם חדש מעודכן')
    const changed = await googleLearnerStrategy.authenticate({ headers: authHeaders(), payload: after })
    assert.equal(changed.user?.name, 'שם חדש מעודכן')
    assert.equal(changed.user?.email, 'learner@example.invalid')

    // The handler must write through the same users record using only the
    // authenticated id, and must preserve its receiver on Payload.update.
    const calls = []
    const writable = {
      config: first.config,
      async auth() {
        assert.equal(this, writable)
        return { user: { id: 7, role: 'learner', disabled: false } }
      },
      async update(args) {
        assert.equal(this, writable)
        calls.push(args)
      },
    }
    const response = await handleAccountNameUpdate(writable, new Request('https://app.example.invalid/account/name', {
      method: 'POST',
      headers: { Origin: 'https://app.example.invalid', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'שם חדש מעודכן' }),
    }))
    assert.equal(response.status, 200)
    assert.deepEqual(calls, [{
      collection: 'users', id: 7, data: { name: 'שם חדש מעודכן' }, overrideAccess: true, depth: 0,
    }])
    assert.equal(calls[0].data.email, undefined)
    assert.equal(accountCopy.nameEdit.genericError.length > 0, true)
  } finally {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
