import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {CourseSpaceCover, CourseSpaceMark} from '../app/(learner)/_components/course-space-brand'
import {courseBrandForSyntheticFixture} from '../staging/course-brand-preset'

test('same presentation template renders two explicit synthetic presets independently', () => {
  const render = (preset: 'deep-green-ripple' | 'indigo-lines') => {
    const brand = courseBrandForSyntheticFixture({kind:'synthetic-course-presentation',preset})
    return renderToStaticMarkup(createElement(CourseSpaceMark,{brand})) +
      renderToStaticMarkup(createElement(CourseSpaceCover,{brand}))
  }
  const green = render('deep-green-ripple'), blue = render('indigo-lines')
  assert.match(green,/data-course-mark="ripple"/)
  assert.match(green,/data-course-cover="horizon-ripple"/)
  assert.match(blue,/data-course-mark="linework"/)
  assert.match(blue,/data-course-cover="abstract-geometry"/)
  assert.doesNotMatch(blue,/horizon-ripple|#15453b/)
  assert.doesNotMatch(green,/abstract-geometry|#333c70/)
  assert.match(green,/aria-hidden="true"/)
  assert.match(blue,/aria-hidden="true"/)
  assert.doesNotMatch(green + blue,/<img|<image|https?:\/\//)
})

test('default brand displays a local neutral mark and no pretend cover', () => {
  const brand = courseBrandForSyntheticFixture()
  assert.match(renderToStaticMarkup(createElement(CourseSpaceMark,{brand})),/data-course-mark="platform"/)
  assert.equal(renderToStaticMarkup(createElement(CourseSpaceCover,{brand})),'')
})
