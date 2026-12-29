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
  const prior = {
    hero: {eyebrow: field(hero, 'Eyebrow / tag'), title: field(hero, 'Main heading'), body: field(hero, 'Subtitle'), primaryLabel: field(hero, 'Primary CTA'), secondaryLabel: 'מי אני'},
    explore: {title: field(explore, 'Heading'), body: field(explore, 'Intro'), entries: ['נשימה', 'מים', 'מערכות'].map((title, i) => {
      const block = explore.split('- 0' + (i + 1) + ' · ' + title + ':\n  ')[1]
      return {title, body: block.split('\n')[0], linkLabel: block.split('Link label: ')[1].split('\n')[0]}
    })},
    catalog: {title: field(catalog, 'Heading'), body: field(catalog, 'Intro'), descriptions: [...catalog.matchAll(/card description:\n  (.+)/g)].map(match => match[1])},
    about: {title: field(about, 'Page title / H1'), subtitle: field(about, 'Subtitle'), paragraphs: paragraphs.slice(0, 2), intro,
      areas: areas.map(line => line.slice(2)), disclaimer: paragraphs[3], closing: paragraphs[4], email: paragraphs[4].match(/[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+/)[0].replace(/\.$/, '')},
  }
  const latest = require('../ops/qa/approved-site-copy.cjs').expectedCopy(root)
  const digital = require('./fixtures/home-digital-space-approved.json')
  return {...prior,
    hero: {...prior.hero, title: digital.T, body: digital.L},
    explore: {...prior.explore, entries: prior.explore.entries.map((entry, index) => ({...entry, body: latest.home.domains[index], linkLabel: index === 1 ? 'לסדרה על התייבשות כרונית' : entry.linkLabel}))},
    values: {title: digital.H4, sentences: [digital.S2, digital.S3, digital.S5]},
    catalog: {...prior.catalog, title: digital.H2, body: latest.home.catalog, descriptions: latest.home.courses},
    about: {...prior.about, subtitle: latest.about.paragraphs[0], paragraphs: latest.about.paragraphs.slice(0, 1), intro: latest.about.paragraphs[1],
      areas: latest.about.areas, disclaimer: latest.about.paragraphs[2], closing: latest.about.paragraphs[3],
      email: latest.about.paragraphs[3].match(/[a-z0-9.]+@[a-z0-9.]+/)[0].replace(/\.$/, '')},
  }

}
