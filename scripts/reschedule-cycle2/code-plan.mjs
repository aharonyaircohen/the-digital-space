// Pure code-artifact planner. It consumes a map of allowlisted filename -> source text
// and returns precise file:line old/new replacements plus approval and deferred notes.
// It never reads files, never writes files and never changes body/title/landing copy.
import {fail} from './errors.mjs'
import {buildSchedule, canonicalJson} from './planner.mjs'
import {addCalendarDays, formatJerusalem, zonedParts} from './time.mjs'

export const CODE_SOURCE_ALLOWLIST = Object.freeze([
  'emails/masa-cycle2.ts',
  'surveys/masa-cycle2.ts',
  'emails/schedule.ts',
  'landing/site.ts',
  'app/(landing)/courses/masa-banishima/page.tsx',
  'tests/emails.test.mjs',
  'tests/email-dry-run.test.mjs',
  'tests/email-copy-set.test.mjs',
  'tests/email-job-heartbeat.test.mjs',
  'tests/email-preview-provider.test.mjs',
  'tests/email-suppression.test.mjs',
  'tests/landing-intro-evening.test.mjs',
  'tests/landing-page-copy.test.mjs',
  'docs/course-emails.md',
  'docs/specs/course-emails.md',
  'docs/course-surveys.md',
])

export function isCodeSourceAllowed(path) {
  return CODE_SOURCE_ALLOWLIST.includes(path) || /^tests\/email[^/]*\.mjs$/.test(path) || isReadinessPath(path)
}

function shortDate(iso) {
  const parts = zonedParts(iso)
  return `${parts.day}.${parts.month}`
}

function shortDateTime(iso) {
  const parts = zonedParts(iso)
  return `${parts.day}.${parts.month} ${parts.time}`
}

function timeRange(values) {
  const times = [...new Set(values.map(value => zonedParts(value).time))]
  return times.length === 1 ? times[0] : times.join('–')
}

// Both the original seed and an already-generated seed are valid inputs. Recognise
// either spelling so a second plan updates the same anchors instead of duplicating them.
const SCALAR_EXPR = /israelWinter\('[^']*', '[^']*'\)|new Date\('[^']*'\)/
const SURVEY_CONST = new RegExp(`^export const masaSurveyAfterOpensAt = (?:${SCALAR_EXPR.source})`)

function replaceScalar(line, key, value) {
  const pattern = new RegExp(`(${key}: )(?:${SCALAR_EXPR.source})`)
  return line.replace(pattern, `$1new Date('${value}')`)
}

function replaceSurveyConst(line, value) {
  return line.replace(SURVEY_CONST, `export const masaSurveyAfterOpensAt = new Date('${value}')`)
}

function createResult(path, source) {
  return {path, source, edits: new Map(), approvals: [], deferred: [], detected: []}
}

function editLine(result, index, transform) {
  if (index < 0) return false
  const oldLine = result.lines[index]
  const current = result.edits.get(index)?.newText ?? oldLine
  const next = transform(current)
  if (next !== oldLine) result.edits.set(index, {line: index + 1, oldText: oldLine, newText: next})
  return next !== oldLine
}

function insertAfter(result, index, block) {
  if (index < 0) return false
  return editLine(result, index, line => `${line}\n${block}`)
}

function approve(result, entry) {
  const key = `${entry.line}:${entry.kind}:${entry.oldText}`
  if (result.approvals.some(item => `${item.line}:${item.kind}:${item.oldText}` === key)) return
  result.approvals.push({path: result.path, requires: 'Aharon text approval', ...entry})
}

function defer(result, entry) {
  const key = `${entry.line}:${entry.reason}`
  if (result.deferred.some(item => `${item.line}:${item.reason}` === key)) return
  result.deferred.push({path: result.path, ...entry})
}

function detect(result, index, value, classification, action) {
  result.detected.push({path: result.path, line: index + 1, value, classification, action})
}

function finish(result) {
  result.replacements = [...result.edits.values()].sort((a, b) => a.line - b.line)
  delete result.edits
  delete result.lines
  return result
}

export function applyReplacements(source, replacements) {
  const lines = source.split('\n')
  for (const replacement of [...replacements].sort((a, b) => b.line - a.line)) {
    if (lines[replacement.line - 1] !== replacement.oldText) fail('SOURCE_UNREADABLE')
    lines.splice(replacement.line - 1, 1, ...replacement.newText.split('\n'))
  }
  return lines.join('\n')
}

function planMasaEmails(result, schedule) {
  result.lines.forEach((line, index) => { if (/^import \{ israelWinter \}/.test(line)) editLine(result, index, () => '') })
  const find = regex => result.lines.findIndex(line => regex.test(line))
  const sessionIndex = find(/^const sessionDays = \[/)
  if (sessionIndex >= 0) {
    const dates = Array.from({length: 7}, (_, index) => addCalendarDays(schedule.start, index))
    editLine(result, sessionIndex, () => `const sessionDays = [${dates.map(date => `'${date}'`).join(', ')}]`)
  } else defer(result, {line: 0, reason: 'sessionDays anchor not found; review manually'})
  const recordingIndex = find(/^const recordingDays = \[/)
  if (recordingIndex >= 0) {
    const dates = Array.from({length: 7}, (_, index) => addCalendarDays(schedule.start, index + 1))
    editLine(result, recordingIndex, () => `const recordingDays = [${dates.map(date => `'${date}'`).join(', ')}]`)
  } else defer(result, {line: 0, reason: 'recordingDays anchor not found; review manually'})
  const surveyIndex = find(SURVEY_CONST)
  if (surveyIndex >= 0) editLine(result, surveyIndex, line => replaceSurveyConst(line, schedule.closing.sendAt))
  const arrays = [
    ['n1DaySendAt', schedule.dayMornings],
    ['n1ReminderSendAt', schedule.reminders],
    ['n1ReminderSendUntil', schedule.evenings],
  ].map(([name, values]) => ({
    text: `const ${name} = [${values.map(value => `'${value}'`).join(', ')}]`,
    index: find(new RegExp(`^const ${name} = \\[`)),
  }))
  if (arrays.some(item => item.index >= 0)) {
    // Already generated: rewrite the existing declarations in place, never add a second block.
    const anchor = arrays.filter(item => item.index >= 0).at(-1).index
    for (const item of arrays) {
      if (item.index >= 0) editLine(result, item.index, () => item.text)
      else insertAfter(result, anchor, item.text)
    }
  } else {
    const courseIndex = find(/^const course = \{/)
    if (courseIndex >= 0) insertAfter(result, courseIndex, [
      '// N1 reschedule: explicit UTC instants for Asia/Jerusalem wall times (DST-safe).',
      ...arrays.map(item => item.text),
    ].join('\n'))
  }
  const findAfter = (index, regex, span = 4) => {
    for (let i = index; i < Math.min(index + span, result.lines.length); i++) if (regex.test(result.lines[i])) return i
    return -1
  }
  const welcomeKey = find(/key: 'welcome'/)
  const welcomeIndex = welcomeKey >= 0 ? findAfter(welcomeKey, /sendUntil:/) : -1
  if (welcomeIndex >= 0) editLine(result, welcomeIndex, line => replaceScalar(line, 'sendUntil', schedule.welcomeUntil))
  const openingKey = find(/key: 'opening-survey'/)
  const openingIndex = openingKey >= 0 ? findAfter(openingKey, /sendAt:/) : -1
  if (openingIndex >= 0) editLine(result, openingIndex, line => {
    let next = replaceScalar(line, 'sendAt', schedule.opening.sendAt)
    next = replaceScalar(next, 'sendUntil', schedule.opening.sendUntil)
    return next
  })
  const daySendIndex = find(/sendAt: israelWinter\(day, '08:00'\)/)
  if (daySendIndex >= 0) editLine(result, daySendIndex, line => line.replace(/israelWinter\(day, '08:00'\)/, 'new Date(n1DaySendAt[index])'))
  const reminderIndex = find(/sendAt: israelWinter\(day, '20:30'\), sendUntil: israelWinter\(day, '21:00'\)/)
  if (reminderIndex >= 0) editLine(result, reminderIndex, line => line
    .replace(/israelWinter\(day, '20:30'\)/, 'new Date(n1ReminderSendAt[index])')
    .replace(/israelWinter\(day, '21:00'\)/, 'new Date(n1ReminderSendUntil[index])'))
  const closingKey = find(/key: 'closing-survey'/)
  const closingIndex = closingKey >= 0 ? findAfter(closingKey, /sendAt:/) : -1
  if (closingIndex >= 0) editLine(result, closingIndex, line => {
    let next = replaceScalar(line, 'sendAt', schedule.closing.sendAt)
    next = replaceScalar(next, 'sendUntil', schedule.closing.sendUntil)
    return next
  })

  // Date-bearing titles and body times: propose only, never edit.
  let inBody = false
  result.lines.forEach((line, index) => {
    if (/\btitle:/.test(line)) {
      let proposed = null
      const opening = /title: 'שאלון פתיחה \((\d{1,2})\.(\d{1,2}) (\d{2}:\d{2})\)'/.exec(line)
      const closing = /title: 'שאלון סיום \((\d{1,2})\.(\d{1,2}) (\d{2}:\d{2})\)'/.exec(line)
      const reminder = /title: `תזכורת מפגש \$\{index \+ 1\} \(\$\{day\.slice\(8, 10\)\}\.12 20:30\)`/.exec(line)
      const day = /title: `יום \$\{index \+ 1\}: הקלטה \(\$\{day\.slice\(8, 10\)\}\.12 08:00\)`/.exec(line)
      if (opening) proposed = line.replace(opening[0], `title: 'שאלון פתיחה (${shortDateTime(schedule.opening.sendAt)})'`)
      else if (closing) proposed = line.replace(closing[0], `title: 'שאלון סיום (${shortDateTime(schedule.closing.sendAt)})'`)
      else if (reminder) proposed = line.replace(reminder[0], `title: ${JSON.stringify(schedule.reminders.map((value, i) => `תזכורת מפגש ${i + 1} (${shortDateTime(value)})`))}[index]`)
      else if (day) proposed = line.replace(day[0], 'title: `יום ${index + 1}: הקלטה (${day.slice(8, 10)}.${day.slice(5, 7)} 08:00)`')
      if (proposed && proposed !== line) approve(result, {line: index + 1, kind: 'title', oldText: line, proposedText: proposed})
      detect(result, index, line.match(/\([^)]*\)/)?.[0] ?? '', 'title-date', proposed === line ? 'unchanged' : 'approval-only')
    }
    const bodyStart = /\bbody:/.exec(line)
    if (bodyStart) {
      const rest = line.slice(bodyStart.index + bodyStart[0].length).trim()
      // Conditional daily body expressions continue on the following line.
      inBody = !rest.startsWith('`') || !rest.slice(1).includes('`')
    }
    if (inBody || bodyStart) {
      let proposed = line
      proposed = proposed.replace(/מיום שני 7\.12 עד 13\.12, בשעה 21:00/, `מיום ${['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][new Date(`${schedule.start}T00:00:00Z`).getUTCDay()]} ${shortDate(schedule.start)} עד ${shortDate(schedule.evenings[6])}, בשעה ${schedule.time}`)
      proposed = proposed.replace(/ב-6\.12 בשעה 20:00/, `ב-${shortDate(schedule.introInstant)} בשעה ${zonedParts(schedule.introInstant).time}`)
      proposed = proposed.replace(/המפגש הראשון הוא ביום שני, 7\.12, בשעה 21:00/, `המפגש הראשון הוא ביום ${['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][new Date(`${schedule.start}T00:00:00Z`).getUTCDay()]}, ${shortDate(schedule.start)}, בשעה ${schedule.time}`)
      proposed = proposed.replace(/נתראה הערב ב-21:00!/, `נתראה הערב ב-${schedule.time}!`)
      proposed = proposed.replace(/בעוד חצי שעה, ב-21:00, מתחילים/, `בעוד חצי שעה, ב-${schedule.time}, מתחילים`)
      if (proposed !== line) approve(result, {line: index + 1, kind: 'body', oldText: line, proposedText: proposed})
      if (/\d{1,2}\.\d{1,2}|\d{2}:\d{2}/.test(line)) detect(result, index, line.trim(), 'body-date', proposed === line ? 'unchanged' : 'approval-only')
      if (!bodyStart && line.includes('`')) inBody = false
    }
  })
}

function planSurveyEmails(result, schedule) {
  result.lines.forEach((line, index) => { if (/^import \{ israelWinter \}/.test(line)) editLine(result, index, () => '') })
  const index = result.lines.findIndex(line => SURVEY_CONST.test(line))
  if (index < 0) {
    defer(result, {line: 0, reason: 'masaSurveyAfterOpensAt anchor not found'})
    return
  }
  editLine(result, index, line => replaceSurveyConst(line, schedule.closing.sendAt))
}

function planLandingSite(result, schedule) {
  const index = result.lines.findIndex(line => /^export const introEveningCutoff = new Date\(/.test(line))
  if (index < 0) {
    defer(result, {line: 0, reason: 'introEveningCutoff anchor not found'})
    return
  }
  editLine(result, index, () => `export const introEveningCutoff = new Date('${schedule.introCutoff}')`)
  const comment = result.lines.findIndex(line => /Israel standard time \(UTC\+2\) applies throughout December 2026/.test(line))
  if (comment >= 0) defer(result, {line: comment + 1, reason: 'comment is December-specific; update with landing wording approval'})
}

function planScheduleHelper(result) {
  const comment = result.lines.findIndex(line => /Israel standard time \(UTC\+2\) applies throughout December 2026/.test(line))
  if (comment >= 0) defer(result, {line: comment + 1, reason: 'israelWinter is fixed UTC+2; generated seed uses explicit UTC Dates and never calls it in summer'})
  const helper = result.lines.findIndex(line => /export function israelWinter/.test(line))
  if (helper >= 0) defer(result, {line: helper + 1, reason: 'shared helper stays unchanged; do not repurpose it for DST dates'})
}

function cyclePinValue(line, schedule) {
  if (/byKey\['opening-survey'\]\.sendAt/.test(line)) return schedule.opening.sendAt
  if (/byKey\['day-1'\]\.sendAt/.test(line)) return schedule.dayMornings[0]
  if (/byKey\['day-7'\]\.sendAt/.test(line)) return schedule.dayMornings[6]
  if (/byKey\['reminder-1'\]\.sendAt/.test(line)) return schedule.reminders[0]
  if (/byKey\['reminder-7'\]\.sendUntil/.test(line)) return schedule.evenings[6]
  if (/byKey\['closing-survey'\]\.sendAt/.test(line)) return schedule.closing.sendAt
  return null
}

function planEmailTests(result, schedule) {
  let testName = ''
  result.lines.forEach((line, index) => {
    const testMatch = /test\('([^']*)'/.exec(line)
    if (testMatch) testName = testMatch[1]
    const iso = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z/g
    const matches = [...line.matchAll(iso)]
    for (const match of matches) {
      const classification = /cycle 2/i.test(testName) ? 'cycle-pin' : 'generic-fixture'
      detect(result, index, match[0], classification, classification === 'cycle-pin' ? 'replace' : 'unchanged')
      if (classification !== 'cycle-pin') {
        defer(result, {line: index + 1, reason: 'independent generic schedule fixture; not tied to the cycle'})
        continue
      }
      const replacement = cyclePinValue(line, schedule)
      if (!replacement) {
        defer(result, {line: index + 1, reason: 'cycle-pin literal has no known key mapping; review manually'})
        continue
      }
      editLine(result, index, current => current.replace(match[0], replacement))
    }
    if (/byKey.*body/.test(line) && /21:00|7\\.12|6\\.12/.test(line)) defer(result, {line: index + 1, reason: 'body-copy assertion; update only with Aharon text approval'})
    const winter = /israelWinter\('(\d{4}-\d{2}-\d{2})', '(\d{2}:\d{2})'\)/g
    for (const match of line.matchAll(winter)) {
      detect(result, index, match[0], 'generic-fixture', 'unchanged')
      defer(result, {line: index + 1, reason: 'israelWinter helper fixture; independent of the cycle'})
    }
  })
}

function planLandingIntroTest(result, schedule) {
  const cutoffLine = result.lines.findIndex(line => /^const cutoff = new Date\('/.test(line))
  if (cutoffLine < 0) {
    defer(result, {line: 0, reason: 'cutoff fixture not found'})
    return
  }
  const oldCutoff = /new Date\('([^']+)'\)/.exec(result.lines[cutoffLine])?.[1]
  if (!oldCutoff) return
  const delta = new Date(schedule.introCutoff).getTime() - new Date(oldCutoff).getTime()
  const iso = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})/g
  result.lines.forEach((line, index) => {
    const matches = [...line.matchAll(iso)]
    if (!matches.length) return
    let changed = false
    for (const match of matches) {
      const shifted = new Date(new Date(match[0]).getTime() + delta).toISOString()
      if (shifted !== match[0]) changed = true
      detect(result, index, match[0], 'intro-cutoff-relative', 'shift-by-cutoff-delta')
    }
    if (changed) editLine(result, index, current => current.replace(iso, value => new Date(new Date(value).getTime() + delta).toISOString()))
  })
  const titleLine = result.lines.findIndex(line => /test\('the intro-evening cut-off is/.test(line))
  if (titleLine >= 0) {
    const parts = zonedParts(schedule.introCutoff)
    editLine(result, titleLine, line => line.replace(/the intro-evening cut-off is [^']+/, `the intro-evening cut-off is ${parts.day}.${parts.month}.${parts.year} ${parts.time} Israel time (${formatJerusalem(schedule.introCutoff).match(/UTC[^)]+/)?.[0] ?? 'UTC+2'})`))
  }
}

function planLandingCopy(result) {
  result.lines.forEach((line, index) => {
    if (!/7\.12|6\.12/.test(line)) return
    detect(result, index, line.trim(), 'landing-copy', 'deferred')
    defer(result, {line: index + 1, reason: 'copy to update when courseDatesAnnounced is turned on'})
  })
}

function planLandingPage(result) {
  result.lines.forEach((line, index) => {
    if (!/7\.12|6\.12/.test(line)) return
    detect(result, index, line.trim(), 'landing-copy', 'deferred')
    defer(result, {line: index + 1, reason: 'copy to update when courseDatesAnnounced is turned on'})
  })
}

function planSpecDoc(result, schedule) {
  result.lines.forEach((line, index) => {
    let next = line
    if (/^\| welcome \|/.test(line)) next = `| welcome | on enrollment | until ${shortDateTime(schedule.welcomeUntil)} | new draft |`
    else if (/^\| opening-survey \|/.test(line)) next = `| opening-survey | ${shortDateTime(schedule.opening.sendAt)} | until ${shortDateTime(schedule.opening.sendUntil)} (catch-up) | new draft |`
    else if (/^\| day-1 … day-7 \|/.test(line)) next = `| day-1 … day-7 | ${shortDate(schedule.dayMornings[0])}–${shortDate(schedule.dayMornings[6])} 08:00 | 12h | Courses handoff (approved for Smoove) |`
    else if (/^\| reminder-1 … reminder-7 \|/.test(line)) next = `| reminder-1 … reminder-7 | ${shortDate(schedule.evenings[0])}–${shortDate(schedule.evenings[6])} ${timeRange(schedule.reminders)} | until ${timeRange(schedule.evenings)} | draft; no Zoom link — the email says the link will be sent in the WhatsApp group |`
    else if (/^\| closing-survey \|/.test(line)) next = `| closing-survey | ${shortDateTime(schedule.closing.sendAt)} | until ${shortDateTime(schedule.closing.sendUntil)} | new draft; the after survey opens by date at the same time |`
    else if (/^- By 6\.12:/.test(line)) next = line.replace(/6\.12/, shortDate(schedule.introInstant))
    else if (/^- 7\.12:/.test(line)) next = `- ${shortDate(schedule.start)}: opening survey ${zonedParts(schedule.opening.sendAt).time}, reminder ${timeRange(schedule.reminders)}, session ${schedule.time}.`
    if (next !== line) {
      editLine(result, index, () => next)
      detect(result, index, line, 'documentation-schedule', 'replace')
    } else if (/\d{1,2}\.\d{1,2}/.test(line)) {
      detect(result, index, line, 'documentation-date', 'unchanged')
    }
  })
}

function planDocsDates(result) {
  result.lines.forEach((line, index) => {
    if (/\d{1,2}\.\d{1,2}\.\d{4}|\d{1,2}\.\d{1,2}/.test(line)) detect(result, index, line.trim(), 'documentation-date', 'unchanged')
  })
}

function handlerFor(path) {
  if (path === 'emails/masa-cycle2.ts') return planMasaEmails
  if (path === 'surveys/masa-cycle2.ts') return planSurveyEmails
  if (path === 'emails/schedule.ts') return planScheduleHelper
  if (path === 'landing/site.ts') return planLandingSite
  if (path === 'app/(landing)/courses/masa-banishima/page.tsx') return planLandingPage
  if (path === 'tests/landing-intro-evening.test.mjs') return planLandingIntroTest
  if (path === 'tests/landing-page-copy.test.mjs') return planLandingCopy
  if (path === 'docs/specs/course-emails.md') return planSpecDoc
  if (path === 'docs/course-emails.md' || path === 'docs/course-surveys.md') return planDocsDates
  if (/^tests\/email.*\.mjs$/.test(path)) return planEmailTests
  if (isReadinessPath(path)) return planReadiness
  return null
}

export function planCodeChanges({sources, input}) {
  if (!sources || typeof sources !== 'object') fail('SOURCE_UNREADABLE')
  const schedule = buildSchedule(input)
  const files = []
  const unsupported = []
  for (const [path, source] of Object.entries(sources).sort(([a], [b]) => a.localeCompare(b))) {
    if (typeof source !== 'string') fail('SOURCE_UNREADABLE')
    const handler = handlerFor(path)
    if (!handler) {
      unsupported.push(path)
      continue
    }
    if (!isCodeSourceAllowed(path)) fail('SOURCE_NOT_ALLOWED')
    const result = createResult(path, source)
    result.lines = source.split('\n')
    handler(result, schedule)
    files.push(finish(result))
  }
  const summary = {
    files: files.length,
    replacements: files.reduce((total, file) => total + file.replacements.length, 0),
    approvals: files.reduce((total, file) => total + file.approvals.length, 0),
    deferred: files.reduce((total, file) => total + file.deferred.length, 0),
    detected: files.reduce((total, file) => total + file.detected.length, 0),
    unsupported,
  }
  const report = {schedule, files, summary, expectedTimes: expectedTimesBlock(schedule),
    readinessCopies: files.filter(file => isReadinessPath(file.path)).map(file => file.path),
    titleProposals: seedTitleProposals(schedule)}
  report.fingerprint = canonicalJson({
    input: schedule,
    files: files.map(file => ({path: file.path, replacements: file.replacements, approvals: file.approvals, deferred: file.deferred})),
  })
  return report
}

export function formatCodeReport(report) {
  const lines = [`N1 CODE PLAN files=${report.summary.files} replacements=${report.summary.replacements} approvals=${report.summary.approvals} deferred=${report.summary.deferred}`]
  for (const file of report.files) {
    if (!file.replacements.length) { lines.push(`CHECKED ${file.path}: no automatic timing edit`); continue }
    lines.push(`== ${file.path}`)
    for (const replacement of file.replacements) {
      lines.push(`${file.path}:${replacement.line}`)
      lines.push(`- ${replacement.oldText}`)
      lines.push(`+ ${replacement.newText.split('\n').join('\n+ ')}`)
    }
  }
  for (const file of report.files) {
    for (const approval of file.approvals) {
      lines.push(`APPROVAL ${file.path}:${approval.line} ${approval.kind} (${approval.requires})`)
      lines.push(`  old: ${approval.oldText}`)
      lines.push(`  proposed: ${approval.proposedText}`)
    }
    for (const deferred of file.deferred) {
      lines.push(`DEFERRED ${file.path}:${deferred.line} ${deferred.reason}`)
    }
  }
  if (report.summary.unsupported.length) lines.push(`UNSUPPORTED ${report.summary.unsupported.join(', ')}`)
  lines.push(`T14 repo copies: ${report.readinessCopies.join(', ') || 'none found'}`)
  lines.push('T14 /srv/ops/readiness/t14-readiness.mjs (afdcf935): replace EXPECTED_TIMES AND its old population loop with:')
  lines.push(report.expectedTimes)
  lines.push("T14 manual review: intro cutoff and informational recording dates; VPS is never edited by this tool.")
  lines.push("Seed-based title proposals: needs Aharon's text approval (production titles/body were not selected).")
  for (const proposal of report.titleProposals) lines.push(`TEXT ${proposal.key}: ${proposal.title}`)
  lines.push('N1-CODE-DONE')
  return lines
}

function isReadinessPath(file) {
  return !file.split('/').some(part => part.startsWith('.') || /secret|credential/i.test(part))
    && /(?:^|\/)(?:[^/]*t14[^/]*|[^/]*readiness[^/]*)\.mjs$/i.test(file)
}

export function expectedTimesBlock(schedule) {
  const entries = [
    `  'opening-survey': new Date('${schedule.opening.sendAt}'),`,
    `  'closing-survey': new Date('${schedule.closing.sendAt}'),`,
    `  'welcome': { deadline: new Date('${schedule.welcomeUntil}') },`,
  ]
  for (let i = 0; i < 7; i++) {
    entries.push(`  'day-${i + 1}': new Date('${schedule.dayMornings[i]}'),`)
    entries.push(`  'reminder-${i + 1}': new Date('${schedule.reminders[i]}'),`)
  }
  return ['const EXPECTED_TIMES = {', ...entries, '}'].join('\n')
}

function seedTitleProposals(schedule) {
  return [
    {key: 'welcome', title: 'ברוכים הבאים (מיד אחרי הרשמה)'},
    {key: 'opening-survey', title: `שאלון פתיחה (${shortDateTime(schedule.opening.sendAt)})`},
    ...schedule.dayMornings.map((value, i) => ({key: `day-${i + 1}`, title: `יום ${i + 1}: הקלטה (${shortDateTime(value)})`})),
    ...schedule.reminders.map((value, i) => ({key: `reminder-${i + 1}`, title: `תזכורת מפגש ${i + 1} (${shortDateTime(value)})`})),
    {key: 'closing-survey', title: `שאלון סיום (${shortDateTime(schedule.closing.sendAt)})`},
  ]
}

function planReadiness(result, schedule) {
  const start = result.lines.findIndex(line => /^const EXPECTED_TIMES\s*=\s*\{/.test(line))
  if (start < 0) { defer(result, {line: 0, reason: 'readiness copy found without EXPECTED_TIMES anchor; manual review'}); return }
  let end = start + 1
  while (end < result.lines.length && !/^\}\s*;?\s*$/.test(result.lines[end])) end++
  if (end === result.lines.length) fail('SOURCE_UNREADABLE')
  // Rewrite the block in place, line by line. A generated block already has the
  // expected line count, so an unchanged schedule produces no replacements at all;
  // a shorter original seed folds the surplus entries into its final anchor instead
  // of padding the file with blank lines on every application.
  const expected = expectedTimesBlock(schedule).split('\n')
  const span = end - start + 1
  for (let i = start; i <= end; i++) {
    const offset = i - start
    const text = span > expected.length
      ? (offset < expected.length ? expected[offset] : '')
      : (offset < span - 1 ? expected[offset] : expected.slice(offset).join('\n'))
    editLine(result, i, () => text)
  }
  const loop = result.lines.findIndex((line, i) => i > end && /for \(let i = 1; i <= 7; i\+\+\)/.test(line))
  if (loop >= 0 && result.lines.slice(loop, loop + 8).some(line => line.includes('EXPECTED_TIMES'))) {
    let close = loop + 1
    while (close < result.lines.length && !/^\}\s*$/.test(result.lines[close])) close++
    if (close === result.lines.length) fail('SOURCE_UNREADABLE')
    for (let i = loop; i <= close; i++) editLine(result, i, () => '')
  }
  result.lines.forEach((line, i) => {
    if (i > end && /2026-12|\d{1,2}\.12/.test(line) && !/EXPECTED_TIMES/.test(line))
      defer(result, {line: i + 1, reason: 'T14 cutoff/informational date needs manual review'})
  })
}
