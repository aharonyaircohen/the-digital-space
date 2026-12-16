import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {emptyCourse} from '../../admin/course-overview.ts'

// Render the real TSX without loading Payload's client runtime. Hooks are used
// only for the loading/permission branches; populated views remain hook-free.
export function loadCourseOverview(sourceUrl = new URL('../../app/(payload)/admin/_components/course-overview.tsx', import.meta.url)) {
  const require = createRequire(new URL('../../app/(payload)/admin/_components/course-overview.tsx', import.meta.url))
  const source = readFileSync(sourceUrl, 'utf8')
  const js = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  }}).outputText
  let user = {role: 'admin', disabled: false}
  const localRequire = (id) => {
    if (id === '@payloadcms/ui') return {useAuth: () => ({user}), useDocumentInfo: () => ({id: 42})}
    if (id === 'react') return {useState: value => [value, () => {}], useEffect: () => {}}
    if (id === '../../../../admin/course-overview') return require('../../../../admin/course-overview.ts')
    return require(id)
  }
  const compiled = {exports: {}}
  new Function('require', 'module', 'exports', js)(localRequire, compiled, compiled.exports)
  return {
    render(name, props = {}) {return renderToStaticMarkup(createElement(compiled.exports[name], props))},
    setUser(value) {user = value},
  }
}

export function overviewScenarios() {
  const course = emptyCourse(42, 'Synthetic course')
  const long = {...course, title: 'SyntheticUnbrokenTitle'.repeat(12)}
  const template = {id: 7, key: 'synthetic', title: long.title, sent: 0, pending: 0, failed: 0, dead: 0, unknown: 0, expired: 0,
    missingRecordingLink: false}
  const warning = {...template, id: 8, key: 'day-3', title: 'Day 3', missingRecordingLink: true}
  return [
    {key: 'compact', component: 'CompactCourseOverviewList', props: {courses: [course]}, columns: 10},
    {key: 'long', component: 'CompactCourseOverviewList', props: {courses: [long]}, columns: 10},
    {key: 'empty', component: 'CompactCourseOverviewList', props: {courses: []}, columns: 0},
    {key: 'error', component: 'CompactCourseOverviewList', props: {courses: [], error: true}, columns: 0},
    {key: 'full', component: 'CourseOverviewCard', props: {course: {...long, templates: [template]}}, columns: 7},
    {key: 'warnings', component: 'CourseOverviewCard', props: {course: {...course, templates: [warning, template]}}, columns: 7},
    {key: 'full-error', component: 'CourseOverviewCard', props: {course, error: true}, columns: 7},
    {key: 'dashboard-loading', component: 'DashboardCourseOverview', props: {}, columns: 0},
    {key: 'field-loading', component: 'CourseOverviewField', props: {}, columns: 0},
  ]
}
