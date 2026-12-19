'use strict'
/* eslint-disable @typescript-eslint/no-require-imports -- Shared CommonJS expectations for unit and browser runners. */
// Independent expectations come from the retained approval, never application constants.
const fs = require('node:fs')
const path = require('node:path')
module.exports = function approvedCopy(root = path.resolve(__dirname, '..')) {
  const text = fs.readFileSync(path.join(root, 'tests/fixtures/home-about-approved.md'), 'utf8')
  const field = (source, label) => source.split('- ' + label + ': ')[1].split('\n')[0]
  const hero = text.split('### Hero\n')[1].split('### מה יש במרחב')[0]
  const explore = text.split('### מה יש במרחב\n')[1].split('### הקורסים במרחב')[0]
  const catalog = text.split('### הקורסים במרחב\n')[1].split('### Removed')[0]
  const about = text.split('## 2. Dedicated About Page (/about)')[1]
  const paragraphs = about.split('Body paragraphs:\n\n')[1].trim().split('\n\n')
  const [intro, ...areas] = paragraphs[2].split('\n')
  return {
    hero: {eyebrow: field(hero, 'Eyebrow / tag'), title: field(hero, 'Main heading'), body: field(hero, 'Subtitle'), primaryLabel: field(hero, 'Primary CTA'), secondaryLabel: 'מי אני'},
    explore: {title: field(explore, 'Heading'), body: field(explore, 'Intro'), entries: ['נשימה', 'מים', 'מערכות'].map((title, i) => {
      const block = explore.split('- 0' + (i + 1) + ' · ' + title + ':\n  ')[1]
      return {title, body: block.split('\n')[0], linkLabel: block.split('Link label: ')[1].split('\n')[0]}
    })},
    catalog: {title: field(catalog, 'Heading'), body: field(catalog, 'Intro'), descriptions: [...catalog.matchAll(/card description:\n  (.+)/g)].map(match => match[1])},
    about: {title: field(about, 'Page title / H1'), subtitle: field(about, 'Subtitle'), paragraphs: paragraphs.slice(0, 2), intro,
      areas: areas.map(line => line.slice(2)), disclaimer: paragraphs[3], closing: paragraphs[4], email: paragraphs[4].match(/[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+/)[0].replace(/\.$/, '')},
  }
}
