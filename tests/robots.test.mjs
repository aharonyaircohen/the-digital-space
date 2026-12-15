import assert from 'node:assert/strict'
import test from 'node:test'
import robots from '../app/robots.ts'
import { robotsPolicy } from '../ops/robots.ts'

const production = {APP_ENV: 'production'}
const staging = {APP_ENV: 'staging'}
const local = {APP_ENV: 'local'}

const disallowAll = {rules: [{userAgent: '*', disallow: '/'}]}

test('staging and local robots disallow every agent', () => {
  assert.deepEqual(robotsPolicy(staging), disallowAll)
  assert.deepEqual(robotsPolicy(local), disallowAll)
})

test('production robots disallows private and learner areas', () => {
  const policy = robotsPolicy(production)
  assert.deepEqual(policy, {
    sitemap: 'https://gameofcreation.tech/sitemap.xml',
    rules: [{
      userAgent: '*',
      disallow: ['/admin', '/api', '/learn', '/login', '/emails'],
    }],
  })
})

test('the Next.js robots route uses the shared policy', () => {
  const previous = process.env.APP_ENV
  try {
    process.env.APP_ENV = 'staging'
    assert.deepEqual(robots(), disallowAll)
    process.env.APP_ENV = 'production'
    assert.deepEqual(robots(), {
      sitemap: 'https://gameofcreation.tech/sitemap.xml',
      rules: [{
        userAgent: '*',
        disallow: ['/admin', '/api', '/learn', '/login', '/emails'],
      }],
    })
  } finally {
    if (previous === undefined) delete process.env.APP_ENV
    else process.env.APP_ENV = previous
  }
})
