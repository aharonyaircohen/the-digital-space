import {createRequire} from 'node:module'
// Use the established QA installation; never download a second browser/test stack.
const qaRequire=createRequire(process.env.ADMIN_QA_PACKAGE||'/srv/ops/qa/package.json')
const {test}=qaRequire('playwright/test')
const {runCell}=createRequire(import.meta.url)('../ops/qa/admin-course-reconciliation.cjs')
for(const width of [390,1280])for(const theme of ['light','dark']) {
  test(`English Admin sync ${width} ${theme}`,async()=>{await runCell(width,theme)})
}
