import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const root = new URL('../', import.meta.url)
const source = (file) => readFileSync(new URL(file, root), 'utf8')
const q2b = require('../ops/qa/q2-focus-rings.cjs')

const tokensCss = source('app/tokens.css')
const designCss = source('public/courses/masa-banishima/design.css')
const videoSource = source('app/(learner)/_components/video-course.tsx')
const qaSource = source('ops/qa/post-deploy-qa.cjs')
const q2bSource = source('ops/qa/q2-focus-rings.cjs')
const readme = source('ops/qa/README.md')

// Recorded from the real rendered artwork and the real landing details gradient.
const ARTWORK_SAMPLES = [
  [19, 58, 53], [20, 62, 56], [48, 90, 78], [20, 63, 57], [19, 61, 56], [21, 64, 59], [50, 92, 82],
  [21, 65, 59], [20, 64, 58], [21, 66, 60], [19, 60, 55], [20, 61, 56], [20, 62, 57], [20, 63, 58],
]
const DARK_DETAILS_SAMPLES = [
  [33, 53, 42], [37, 58, 47], [40, 63, 50], [43, 67, 54], [42, 66, 52], [34, 55, 44],
]
const LIGHT_DETAILS_SAMPLES = [
  [240, 234, 220], [239, 233, 219], [240, 234, 220], [239, 233, 219], [240, 234, 220], [239, 233, 219],
]

function hexToRgb(hex) {
  const h = hex.replace('#', '')
  assert.match(h, /^[0-9a-fA-F]{6}$/)
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
}

function tokenHex(css, name) {
  const match = css.match(new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})`))
  assert.ok(match, `missing token ${name}`)
  return match[1]
}

function luminance(rgb) {
  const lin = rgb.map(v => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function contrast(a, b) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (hi + 0.05) / (lo + 0.05)
}

test('gold focus ring clears 4.25:1 against every recorded artwork sample', () => {
  const gold = hexToRgb(tokenHex(tokensCss, '--gold'))
  assert.deepEqual(gold, [241, 184, 117])
  for (const sample of ARTWORK_SAMPLES) {
    const ratio = contrast(gold, sample)
    assert.ok(ratio >= 4.25, `gold vs [${sample}] was ${ratio.toFixed(3)}`)
  }

  // The samples must still come from the real artwork CSS, not a fixture palette.
  const art = source('app/(learner)/_components/course-art.ts')
  assert.match(art, /linear-gradient\(120deg, var\(--learner-ripple-start\), var\(--learner-ripple-end\)\)/)
  assert.match(art, /var\(--learner-ripple-line\)/)
  const stops = ['--learner-ripple-start', '--learner-ripple-end'].map(name => hexToRgb(tokenHex(tokensCss, name)))
  const ripple = tokensCss.match(/--learner-ripple-line:#([0-9a-f]{8});/)
  assert.ok(ripple, 'course art translucent ripple token changed')
  const tint = hexToRgb(ripple[1].slice(0, 6))
  const alpha = parseInt(ripple[1].slice(6, 8), 16) / 255
  const envelope = stops.concat(stops.map(stop => stop.map((v, i) => v * (1 - alpha) + tint[i] * alpha)))
  for (const sample of ARTWORK_SAMPLES) {
    for (let i = 0; i < 3; i++) {
      const values = envelope.map(stop => stop[i])
      assert.ok(sample[i] >= Math.min(...values) - 3 && sample[i] <= Math.max(...values) + 3,
        `sample [${sample}] channel ${i} is outside the CSS artwork gradient envelope`)
    }
  }
})

test('gold clears 6.05:1 on dark details; light details keeps the contextual paper token', () => {
  const gold = hexToRgb(tokenHex(tokensCss, '--gold'))
  const terra = hexToRgb(tokenHex(tokensCss, '--focus-on-paper'))
  assert.deepEqual(terra, [140, 72, 43])
  for (const sample of DARK_DETAILS_SAMPLES) {
    assert.ok(contrast(gold, sample) >= 6.05, `gold vs dark details [${sample}]`)
  }
  for (const sample of LIGHT_DETAILS_SAMPLES) {
    assert.ok(contrast(terra, sample) >= 4.5, `contextual focus vs light details [${sample}]`)
  }
  assert.match(designCss, /\.details\{[^}]*radial-gradient\(ellipse at 14% 80%,var\(--marketing-details-start\),var\(--marketing-details-end\) 68%\)/)
  assert.match(designCss, /\[data-light\] \.details\{[^}]*radial-gradient\(ellipse at 14% 80%,var\(--marketing-details-start\),var\(--marketing-details-end\) 68%\)/)
  assert.match(tokensCss, /:root\{[^}]*--marketing-details-start:#2c4537;[^}]*--marketing-details-end:#15231d;/)
  assert.match(tokensCss, /\[data-light\]\{[^}]*--marketing-details-start:#f0eadc;[^}]*--marketing-details-end:#efe9db;/)
  // Unrelated focus rings and the global paper token stay exactly as they were.
  assert.match(designCss, /:focus-visible\{outline:2px solid var\(--marketing-focus\);outline-offset:5px;border-radius:var\(--r-sm\)\}/)
  assert.match(tokensCss, /:root\{[^}]*--marketing-focus:#b06a3d;/)
  assert.match(tokensCss, /\[data-light\]\{[^}]*--marketing-focus:#b06a3d;/)
  assert.match(tokensCss, /--paper:#efe9db; --paper-2:#f7f2e7/)
  assert.doesNotMatch(designCss, /:focus-visible\{outline-color:var\(--gold\)/)
})

test('landing details scope the token and keep share controls clear of neighbors', () => {
  assert.match(designCss, /\.details :focus-visible\{outline-color:var\(--focus\);?\}/)
  assert.match(designCss, /\.details \.share-action:focus-visible\{outline-offset:3px\}/)
  // No global rewrite: other sections retain the independent global outline color.
  assert.doesNotMatch(designCss, /^\.details[^{]*\{[^}]*outline:2px solid #f1b875/m)
})

test('only the inactive play button remaps the ring tokens; the paper dialog keeps its own', () => {
  const play = videoSource.match(/<Button variant="contained" size="large" disabled=\{!ready\}[\s\S]*?<\/Button>/)
  assert.ok(play, 'inactive play button changed shape')
  assert.match(play[0], /'--focus': 'var\(--gold\)'/)
  assert.match(play[0], /'--tds-focus-ring': 'var\(--gold\)'/)
  assert.match(play[0], /bgcolor: 'var\(--paper\)', color: 'var\(--ink\)'/)

  const autoNext = videoSource.slice(videoSource.indexOf('{autoNext && <Box role="dialog"'), videoSource.indexOf('</Box>}', videoSource.indexOf('{autoNext && <Box role="dialog"')))
  assert.match(autoNext, /'--focus': 'var\(--focus-on-paper, var\(--learner-paper-focus-fallback\)\)'/)
  assert.match(autoNext, /'--tds-focus-ring': 'var\(--focus-on-paper, var\(--learner-paper-focus-fallback\)\)'/)
  assert.doesNotMatch(autoNext, /var\(--gold\)/)

  // Global tokens are untouched: other controls keep their existing contextual ring.
  assert.match(tokensCss, /--focus:#f1b875; --focus-on-paper:#8c482b; --focus-on-shell:var\(--gold\); --tds-focus-ring:var\(--focus\)/)
  assert.match(tokensCss, /\[data-light\]\{[\s\S]*?--focus:var\(--focus-on-paper\); --focus-on-shell:var\(--focus-on-paper\); --tds-focus-ring:var\(--focus-on-paper\)/)
})

test('Q2B origin, target and forbidden-lesson guards reject unsafe navigation', () => {
  assert.equal(q2b.Q2B_MODE, 'focus-rings')
  assert.equal(q2b.Q2B_STAGING_ORIGIN, 'https://course-hub-private-preview.onrender.com')
  assert.equal(q2b.Q2B_isAllowedQ2Origin('https://course-hub-private-preview.onrender.com'), true)
  assert.equal(q2b.Q2B_isAllowedQ2Origin('https://other.onrender.com'), false)
  assert.equal(q2b.Q2B_isAllowedQ2Origin('https://gameofcreation.tech'), false)
  for (const loopback of ['http://localhost:8866', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
    assert.equal(q2b.Q2B_isAllowedQ2Origin(loopback), true, loopback)
  }
  assert.equal(q2b.Q2B_isAllowedQ2Origin('https://localhost:8866'), false)
  assert.equal(q2b.Q2B_requiresStagingTarget('staging'), true)
  assert.equal(q2b.Q2B_requiresStagingTarget('prod'), false)
  for (const p of ['/learn/17530', '/learn/17530/', '/learn/17532', '/learn/17532/lesson']) {
    assert.equal(q2b.Q2B_isForbiddenLessonPath(p), true, p)
  }
  for (const p of ['/learn', '/learn/1753', '/learn/175301', '/courses/masa-banishima']) {
    assert.equal(q2b.Q2B_isForbiddenLessonPath(p), false, p)
  }
  const origin = q2b.Q2B_STAGING_ORIGIN
  assert.equal(q2b.Q2B_isPermittedQ2Request(`${origin}/courses/masa-banishima`, 'GET', origin), true)
  assert.equal(q2b.Q2B_isPermittedQ2Request(`${origin}/learn/17530`, 'GET', origin), false)
  assert.equal(q2b.Q2B_isPermittedQ2Request(`${origin}/learn/17530?lesson=7`, 'GET', origin), false)
  assert.equal(q2b.Q2B_isPermittedQ2Request(`${origin}/learn/17532`, 'GET', origin), false)
  assert.equal(q2b.Q2B_isPermittedQ2Request('https://other.onrender.com/courses/masa-banishima', 'GET', origin), false)
  assert.equal(q2b.Q2B_isPermittedQ2Request(`${origin}/api/users/login`, 'POST', origin), true)
  assert.equal(q2b.Q2B_isPermittedQ2Request(`${origin}/api/progress-position`, 'POST', origin), false)
  assert.equal(q2b.Q2B_isPermittedQ2Request(`${origin}/api/progress-action`, 'POST', origin), false)
})

test('Q2B screenshots are written under OUT_DIR and the full path is recorded', () => {
  assert.match(q2bSource, /const path = require\('node:path'\)/)
  assert.match(q2bSource, /return path\.join\(outDir, `\$\{shotName\}-\$\{tag\}-\$\{targetId\}\.png`\)/)
  assert.match(q2bSource, /const shot = Q2B_shotPath\(outDir, shotName, tag, targetId\)/)
  assert.match(q2bSource, /const savedShot = await screenshot\(page, shot\)/)
  assert.equal(q2b.Q2B_shotPath('/srv/ops/qa/out', 'q2b-focus-rings-dark-390-landing', 'q2b-dark-390', 'copy'),
    '/srv/ops/qa/out/q2b-focus-rings-dark-390-landing-q2b-dark-390-copy.png')
  assert.match(q2bSource, /shot: savedShot,/)
  assert.match(q2bSource, /screenshot: savedShot,/)
  assert.doesNotMatch(q2bSource, /await screenshot\(page, `\$\{shotName\}/)
})

test('Q2B video discovery accepts a plain /learn/<digits> card labelled קורס וידאו', () => {
  const origin = q2b.Q2B_STAGING_ORIGIN
  const pick = (snapshot) => q2b.Q2B_pickVideoCourse(snapshot, origin, q2b.Q2B_FORBIDDEN_IDS)
  // A fresh enrolled video card has no continue history: plain /learn/2, no ?lesson=.
  assert.deepEqual(pick({ baseURI: `${origin}/learn`, links: ['/learn/2'], cards: [['/learn/2']] }),
    { id: '2', source: 'video-course-card' })
  // A continue link still wins when present, and absolute same-origin hrefs work.
  assert.deepEqual(pick({ baseURI: `${origin}/learn`, links: [`/learn/2`, `${origin}/learn/3?lesson=4`], cards: [['/learn/2']] }),
    { id: '3', source: 'lesson-link' })
  // Forbidden, foreign and non-numeric ids are never returned.
  assert.equal(pick({ baseURI: `${origin}/learn`, links: ['/learn/17530?lesson=1'], cards: [['/learn/17532']] }), null)
  assert.equal(pick({ baseURI: `${origin}/learn`, links: ['https://other.onrender.com/learn/5?lesson=1'],
    cards: [['https://other.onrender.com/learn/5']] }), null)
  assert.equal(pick({ baseURI: `${origin}/learn`, links: ['/learn/preview?lesson=1'], cards: [['/learn/abc']] }), null)
  // A card must resolve to exactly one course id.
  assert.equal(pick({ baseURI: `${origin}/learn`, links: [], cards: [['/learn/2', '/learn/3']] }), null)

  assert.match(q2bSource, /'קורס וידאו'/)
  assert.match(q2bSource, /u\.searchParams\.has\('lesson'\)/)
  assert.match(q2bSource, /Q2B_discoverVideoCourse, \{\s*origin: baseOrigin, forbiddenIds: Q2B_FORBIDDEN_IDS/)
  assert.match(q2bSource, /Q2B_isForbiddenLessonPath\(`\/learn\/\$\{picked\.id\}`\)/)
})

test('Q2B records unrounded contrast plus raw adjacent colors and gradient extrema', () => {
  assert.match(q2bSource, /raw: \{/)
  assert.match(q2bSource, /minRatio: typeof measured\.min === 'number' \? measured\.min : 0/)
  assert.match(q2bSource, /adjacentSamples: measured\.samples \|\| \[\]/)
  assert.match(q2bSource, /gradientStops: measured\.gradientStops \|\| \[\]/)
  assert.match(q2bSource, /exactStops: measured\.exactStops \|\| \[\]/)
  assert.match(q2bSource, /rootBackgroundColor: measured\.rootBackgroundColor \|\| ''/)
  assert.match(q2bSource, /scheme, expectedTheme: scheme, actualTheme,\s*width: vp\.width, height: vp\.height, target: baseUrl/)
  assert.match(q2bSource, /let min = Infinity/)
  assert.match(q2bSource, /reason: 'unparsed-gradient'/)
  assert.doesNotMatch(q2bSource, /\[16, 46, 42, 1\]/)
  // 8-digit hex ripple alpha is parsed, not silently treated as opaque.
  assert.match(q2bSource, /if \(hex\.length === 8\)/)
})

test('Q2B verifies real keyboard :focus-visible, document theme and share-ring geometry', () => {
  assert.match(q2bSource, /target\.matches\(':focus-visible'\)/)
  assert.match(q2bSource, /measured\.focusVisible === true/)
  assert.match(q2bSource, /root\.hasAttribute\('data-light'\)/)
  assert.match(q2bSource, /root\.hasAttribute\('data-dark'\)/)
  assert.match(q2bSource, /actual === scheme/)
  assert.match(q2bSource, /Q2B_inPageGeometry/)
  assert.match(q2bSource, /geometry\.overlapping\.length === 0/)
  assert.match(q2bSource, /!measured\.isShareAction \|\| \(geometry\.overlapping\.length === 0 && measured\.outlineOffset === 3\)/)
  assert.match(q2bSource, /parseFloat\(cs\.outlineWidth\) \|\| 0\) \+ \(parseFloat\(cs\.outlineOffset\) \|\| 0\)/)
  assert.doesNotMatch(q2bSource, /play\.click\(|data-copy.*\.click\(/)
})

test('Q2B install command installs every q2 helper with the exact wildcard', () => {
  const cpLines = readme.split('\n').map(line => line.trim()).filter(line => line.startsWith('cp ops/qa/'))
  assert.deepEqual(cpLines, ['cp ops/qa/post-deploy-qa.cjs ops/qa/q2-*.cjs ops/qa/README.md /srv/ops/qa/'])
  assert.match(readme, /q2-\*\.cjs/)
})

test('Q2B accessible-name check uses browser AX snapshot and rejects blank/incorrect/hidden names', () => {
  // Uses Playwright ariaSnapshot() (browser-computed AX), not aria-label/innerText/value.
  assert.match(q2bSource, /ariaSnapshot\(\)/)
  assert.match(q2bSource, /Q2B_checkAccessibleName\(\{ snapshot: accessibleSnapshot, \.\.\.visibleContent \}\)/)
  assert.match(q2bSource, /accessibleCheck\.ok/)
  assert.match(q2bSource, /accessibleNameSource: 'ariaSnapshot'/)
  assert.match(q2bSource, /function Q2B_accessibleNameFromSnapshot\(snapshot\)/)
  assert.match(q2bSource, /function Q2B_checkAccessibleName\(\{ snapshot, visibleText, visibleParts \}\)/)
  assert.doesNotMatch(q2bSource, /getAttribute\('aria-label'\) \|\| el\.innerText \|\| el\.value/)

  const snap = (role, name) => `- ${role} "${name}":`

  // Correct current names accepted (visible words from the real controls; decorative arrow/svg excluded).
  for (const c of [
    { snapshot: snap('link', 'שמור לי מקום'), visibleText: 'שמור לי מקום' },
    { snapshot: snap('link', 'שיתוף בוואטסאפ'), visibleText: 'שיתוף בוואטסאפ' },
    { snapshot: snap('button', 'העתקת קישור'), visibleText: 'העתקת קישור' },
    { snapshot: snap('button', 'לצפייה בשיעור דרך YouTube'), visibleText: 'לצפייה בשיעור דרך YouTube' },
  ]) {
    const r = q2b.Q2B_checkAccessibleName(c)
    assert.equal(r.ok, true, `expected accept: ${JSON.stringify(c)} got ${JSON.stringify(r)}`)
  }

  // Blank / missing accessible name rejected.
  assert.equal(q2b.Q2B_checkAccessibleName({ snapshot: '', visibleText: 'שמור לי מקום' }).ok, false)
  assert.equal(q2b.Q2B_checkAccessibleName({ snapshot: '- button:', visibleText: 'שמור לי מקום' }).ok, false)
  assert.equal(q2b.Q2B_checkAccessibleName({ snapshot: '- button ""', visibleText: 'העתקת קישור' }).reason, 'missing-accessible-name')

  // Incorrect / unrelated accessible name rejected.
  const wrong = q2b.Q2B_checkAccessibleName({ snapshot: snap('button', 'wrong label'), visibleText: 'העתקת קישור' })
  assert.equal(wrong.ok, false)
  assert.equal(wrong.reason, 'accessible-name-mismatch')

  // Hidden control: aria-hidden removes it from the AX tree, so ariaSnapshot yields no named role line.
  const hidden = q2b.Q2B_checkAccessibleName({ snapshot: '', visibleText: 'שיתוף בוואטסאפ' })
  assert.equal(hidden.ok, false)
  assert.equal(hidden.reason, 'missing-accessible-name')

  // Visible text missing is also rejected (cannot prove name corresponds to visible words).
  assert.equal(q2b.Q2B_checkAccessibleName({ snapshot: snap('button', 'שמור לי מקום'), visibleText: '' }).ok, false)

  // Parser extracts browser-computed name only.
  assert.equal(q2b.Q2B_accessibleNameFromSnapshot('- link "שמור לי מקום":\n  - /url: /x'), 'שמור לי מקום')
  assert.equal(q2b.Q2B_accessibleNameFromSnapshot(''), '')
})

test('Q2B runner is registered once at the requested anchors and isolated mode returns early', () => {
  const importAt = qaSource.indexOf('const Q2B_qa = require(\'./q2-focus-rings.cjs\')')
  const hasFooterAt = qaSource.indexOf('function hasFooterText(')
  assert.ok(importAt >= 0 && importAt < hasFooterAt, 'Q2B import must sit immediately before hasFooterText')
  assert.match(qaSource, /async function Q2B_focusRingsCase\(\{[\s\S]*?\}\) \{[\s\S]*?Q2B_qa\.Q2B_runFocusRingsCase/)

  const signedOutAt = qaSource.indexOf('// ----- Signed-out checks -----')
  const registrationAt = qaSource.indexOf('// ----- Q2B / MODE=focus-rings: scoped registration', signedOutAt)
  const registrationEndAt = qaSource.indexOf('// ----- end Q2B registration -----', registrationAt)
  const nextBlockAt = qaSource.indexOf('\n    {', registrationEndAt)
  assert.ok(signedOutAt >= 0 && registrationAt > signedOutAt && registrationAt < registrationEndAt && registrationEndAt < nextBlockAt)
  const block = qaSource.slice(registrationAt, registrationEndAt)
  assert.match(block, /const Q2B_mode = Q2B_qa\.Q2B_MODE/)
  assert.match(block, /const Q2B_only = getEnv\('Q2_ONLY'\)\.trim\(\)\.toLowerCase\(\)/)
  assert.match(block, /if \(!Q2B_only \|\| Q2B_only === Q2B_mode\)/)
  assert.match(block, /isolated: Q2B_only === Q2B_mode/)
  assert.match(block, /await browser\.close\(\)[\s\S]*?browser = null[\s\S]*?process\.exitCode[\s\S]*?writeOutputs\([\s\S]*?return/)
  assert.doesNotMatch(block, /runMockPlaybackCase|signed-in survey flow/)
  assert.doesNotMatch(block, /\bq2Only\b|\bq2Ok\b/, 'B registration uses its own scoped names')
  assert.equal((qaSource.match(/Q2B_focusRingsCase\(\{/g) || []).length, 2, 'one definition, one default-mode invocation')

  const readmeLine = readme.split('\n').find(line => line.startsWith('- Q2B focus rings'))
  assert.ok(readmeLine, 'README must list the Q2B checks near the network guard bullet')
  assert.match(readmeLine, /Q2_ONLY=focus-rings/)
  assert.match(readmeLine, /390.*1280|1280.*390/)
  const networkIndex = readme.split('\n').findIndex(line => line.startsWith('- Network guard:'))
  assert.equal(readme.split('\n').findIndex(line => line === readmeLine), networkIndex + 1)

  // The unrelated T12 cleanup harness boundaries must remain intact.
  assert.ok(qaSource.includes('      if (savedChanged && !finalVerificationOk) {'))
  assert.ok(qaSource.includes('      // Cleanup\n'))
  assert.ok(qaSource.includes('    async function withWrites('))
})


test('Q2B names preserve the visible words across stacked flex children and reject truncated names', () => {
  const play = {
    snapshot: '- button "לצפייה בשיעור דרך YouTube"',
    // Chromium innerText on the detached clone used by the old reader merged
    // the two visible flex lines. The rendered child parts retain their words.
    visibleText: 'לצפייה בשיעורדרך YouTube',
    visibleParts: ['לצפייה בשיעור', 'דרך YouTube'],
  }
  assert.equal(q2b.Q2B_checkAccessibleName(play).ok, true)
  assert.equal(q2b.Q2B_checkAccessibleName({ ...play, snapshot: '- button "לצפייה בשיעור"' }).ok, false)
  assert.equal(q2b.Q2B_checkAccessibleName({ snapshot: '- button "העתקת"', visibleText: 'העתקת קישור' }).ok, false)
  assert.equal(q2b.Q2B_checkAccessibleName({ ...play, snapshot: '' }).ok, false)
  assert.match(q2bSource, /visibleParts: parts/)
  assert.match(q2bSource, /Array\.from\(clone\.childNodes\)/)
  assert.match(q2bSource, /querySelectorAll\('svg, script, style'\)/)
})
