'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Reuse the existing dotenv exclusion + outbound network guard without its UI hook.
process.env.TASK114_UNIT='1'
require('../ops/qa/task114-env-guard.cjs')
delete process.env.TASK114_UNIT
