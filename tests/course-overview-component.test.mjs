import assert from 'node:assert/strict'
import test from 'node:test'
import {Window} from 'happy-dom'
import {loadCourseOverview, overviewScenarios} from './helpers/course-overview-render.mjs'

test('real overview components preserve group/table semantics across data, empty, error and loading states', () => {
  const component = loadCourseOverview()
  const window = new Window()
  try {
    for (const scenario of overviewScenarios()) {
      window.document.body.innerHTML = component.render(scenario.component, scenario.props)
      const field = window.document.querySelector('fieldset')
      assert.equal(field.dir, 'rtl', scenario.key)
      assert.ok(field.querySelector('legend')?.textContent.trim(), scenario.key)
      if (!scenario.key.endsWith('loading')) assert.equal(field.tabIndex, 0, 'scroll group is keyboard reachable')
      assert.equal(field.querySelectorAll('thead th[scope=col]').length, scenario.columns, scenario.key)
      if (scenario.key.includes('error')) assert.ok(field.querySelector('[role=alert]'), scenario.key)
      if (scenario.key.endsWith('loading')) assert.equal(field.getAttribute('aria-busy'), 'true')
      if (scenario.key === 'warnings') {
        const notes = field.querySelectorAll('[role=note]')
        assert.equal(notes.length, 1, 'exactly one warning for the unlinked day-N template')
        assert.match(notes[0].textContent, /day-3/)
        assert.match(notes[0].textContent, /מייל זה מוחזק כי לא מקושר אליו שיעור הקלטה/)
        assert.match(notes[0].textContent, /לשחרור המייל: יש לפרסם את שיעור ההקלטה באותו קורס ולקשר אותו בשדה requiresLesson/)
      } else {
        assert.equal(field.querySelectorAll('[role=note]').length, 0, scenario.key)
      }
      for (const anchor of field.querySelectorAll('a')) assert.ok(anchor.getAttribute('href').startsWith('/admin/collections/'))
    }
    for (const user of [null, {role: 'learner', disabled: false}, {role: 'admin', disabled: true}]) {
      component.setUser(user)
      assert.equal(component.render('DashboardCourseOverview'), '')
      assert.equal(component.render('CourseOverviewField'), '')
    }
  } finally {window.happyDOM.abort()}
})
