'use strict'
// Installed entry uses only the explicitly selected checkout and loopback fixtures.
const path = require('node:path')
const root = process.env.P1_ARTICLES_REPO
if (!root || !path.isAbsolute(root)) throw new Error('P1_ARTICLES_REPO must be an absolute checkout path')
require(path.join(root, 'ops/qa/home-article-thumbnails.browser.test.cjs'))
require(path.join(root, 'ops/qa/ux-p1-articles.browser.test.cjs'))
