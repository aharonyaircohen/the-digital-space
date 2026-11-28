import { execFileSync } from 'node:child_process'

execFileSync('npm', ['exec', '--', 'payload', 'run', 'tests/google-learner-db.ts'], {
  stdio: 'inherit',
  timeout: 45_000,
  env: {
    ...process.env,
    APP_ENV: 'production',
    NODE_ENV: 'production',
    SERVER_URL: 'https://test.example.invalid',
    GOOGLE_CLIENT_ID: 'production-test-fixture',
    GOOGLE_CLIENT_SECRET: 'production-test-fixture-secret',
  },
})
