import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const REPO = path.resolve(import.meta.dirname, '..')

const SOURCE_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.sql'])
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.next-proof', '.next-proof-t102', '.next-proof-t110', '.next-proof-t110-before', 'media'])
// Not learner-visibility decisions (tests/assertions, migrations, generated types).
const SKIP_PATH_PREFIXES = ['tests/', 'migrations/']
const SKIP_FILES = new Set(['payload-types.ts'])

const PATTERNS = [
  {
    kind: 'sql-state-published',
    reason: "SQL publication-state comparison (= 'published')",
    // Single-equals or <> to single-quoted 'published' (SQL). Excludes JS ==/===/!=/!==/<=/>=.
    // Intentionally broader than "state =" so it also catches dynamic owner builders
    // (e.g. visibilitySql template: `${alias}.${col} = 'published'`).
    re: /(?:(?<!=)(?<![!<>])=(?!=)|<>)\s*'published'/g,
  },
  {
    kind: 'js-state-published-compare',
    reason: 'JS equality/inequality comparison to published state',
    re: /(?:===|!==|==|!=)\s*['"]published['"]|['"]published['"]\s*(?:===|!==|==|!=)/g,
  },
  {
    kind: 'payload-state-equals-published',
    reason: 'Payload Where state equals published filter',
    re: /(?:\bequals|(["'])equals\1)\s*:\s*['"]published['"]/g,
  },
]

function lineNumberAt(text, index) {
  let line = 1
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

function lineTextAt(text, index) {
  let start = index
  while (start > 0 && text[start - 1] !== '\n') start--
  let end = index
  while (end < text.length && text[end] !== '\n') end++
  return text.slice(start, end)
}

function isCommentOnlyLine(lineText) {
  const t = lineText.trimStart()
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')
}

export function scanText(text, file) {
  const matches = []
  for (const pattern of PATTERNS) {
    const re = new RegExp(pattern.re.source, pattern.re.flags)
    for (;;) {
      const m = re.exec(text)
      if (!m) break
      const line = lineNumberAt(text, m.index)
      const lineText = lineTextAt(text, m.index)
      if (isCommentOnlyLine(lineText)) continue
      matches.push({
        kind: pattern.kind,
        reason: pattern.reason,
        file,
        line,
        lineText,
        matchText: m[0],
        index: m.index,
      })
    }
  }
  return matches.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind))
}

function walk(dir, repoRoot = dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const rel = path.relative(repoRoot, full).replaceAll('\\', '/')
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || /^\.next-proof-waitlist-[0-9]+$/.test(entry.name)) continue
      if (entry.isSymbolicLink()) continue
      out.push(...walk(full, repoRoot))
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      if (entry.isSymbolicLink()) {
        let real
        let realRoot
        try {
          real = fs.realpathSync(full)
          realRoot = fs.realpathSync(repoRoot)
        } catch {
          continue
        }
        if (!real.startsWith(realRoot + path.sep) && real !== realRoot) continue
      }
      if (SOURCE_EXT.has(path.extname(entry.name))) out.push({ full, rel })
    }
  }
  return out
}

function ruleMatches(rule, match, fileText) {
  if (rule.file !== match.file) return false
  if (rule.kind !== match.kind) return false
  const line = match.lineText
  if (rule.lineIncludes && !line.includes(rule.lineIncludes)) return false
  if (rule.lineIncludesAlso && !line.includes(rule.lineIncludesAlso)) return false
  const lines = fileText.split('\n')
  const idx = match.line - 1
  if (rule.contextIncludes) {
    const n = rule.contextWindowLines ?? 6
    const window = lines.slice(Math.max(0, idx - n), Math.min(lines.length, idx + n + 1)).join('\n')
    if (!window.includes(rule.contextIncludes)) return false
  }
  if (rule.contextAfterIncludes) {
    const n = rule.contextAfterLines ?? 3
    const window = lines.slice(idx, Math.min(lines.length, idx + n + 1)).join('\n')
    if (!window.includes(rule.contextAfterIncludes)) return false
  }
  if (rule.contextBeforeIncludes) {
    const n = rule.contextBeforeLines ?? 10
    const window = lines.slice(Math.max(0, idx - n), idx + 1).join('\n')
    if (!window.includes(rule.contextBeforeIncludes)) return false
  }
  return true
}

function formatViolations(violations) {
  return violations
    .map((v) => `- ${v.file}:${v.line} [${v.kind}] ${v.reason}\n  ${v.lineText.trim()}`)
    .join('\n')
}

// Precise allow-list. Each entry binds to one legitimate independent case (not a whole file).
// Each precise entry permits one occurrence; copied exceptions exhaust that allowance.
const ALLOWED = [
  {file:'journey/open.ts',kind:'sql-state-published',lineIncludes:"if(input.publishReviewedCourse)await db.query",lineIncludesAlso:"UPDATE courses SET state='published'",reason:'Tasks#135 explicit Admin-reviewed publication WRITE command, not a visibility predicate. Ordinary course/lesson visibility remains owned by content/visibility.ts.'},
  ...['app/(landing)/courses/chronic-dehydration/enroll/page.tsx', 'courses/free-enrollment-postgres.ts'].map(file => ({file, kind: 'sql-state-published', lineIncludes: "AND state='published' AND archived_at IS NULL", reason: 'Tasks#76 fixed free-grant eligibility prerequisite; narrower than ordinary enrolled-course visibility, no general learner visibility decision.'})),
  {file:'surveys/model.ts',kind:'payload-state-equals-published',lineIncludes:"filterOptions: ({data})",reason:'Assignment picker restricts to immutable published revisions; independent of content publication visibility.'},
  ...["originalDoc?.status ===", "data.publishedAt =", "data.publishedBy =", "collection.slug === 'survey-revisions'"].map(lineIncludes => ({file:'surveys/admin.ts',kind:'js-state-published-compare',lineIncludes,reason:'Immutable revision authoring/publication invariant, not course or lesson visibility.'})),
  {file:'surveys/model.ts',kind:'js-state-published-compare',lineIncludes:"validate: (v: unknown)",reason:'Survey revision status input validator, not learner content visibility.'},
  {file:'surveys/runtime.ts',kind:'sql-state-published',lineIncludes:"r.status='published'",reason:'Pinned immutable survey definition eligibility; course and lesson visibility use the canonical owner.'},

  {file:'surveys/phase2.mjs',kind:'sql-state-published',lineIncludes:"OR v.status<>'published'",reason:'Migration parity verifies immutable published response evidence, not learner visibility.'},
  ...["to_jsonb(OLD)->>'status'", 'IF NOT EXISTS(SELECT 1 FROM survey_revisions', 'IF a.survey_id<>r.survey_id', 'IF r.survey_id<>a.survey_id'].map(lineIncludes => ({file: 'surveys/phase2.sql', kind: 'sql-state-published', lineIncludes, reason: 'Immutable survey evidence and assignment write validation; not content visibility.'})),

  {file: 'cms/lifecycle.ts', kind: 'payload-state-equals-published', lineIncludes: 'export const publishedContent:', reason: 'Shared public editorial lifecycle owner.'},
  {file: 'cms/lifecycle.ts', kind: 'payload-state-equals-published', lineIncludes: 'where: {and: [{[collection', reason: 'Write guard: retain published media references.'},
  {file: 'cms/protections.ts', kind: 'sql-state-published', lineIncludes: 'FOR r IN SELECT cms_document', reason: 'Database media archive reference write guard.'},
  {file: 'cms/lifecycle.ts', kind: 'js-state-published-compare', lineIncludes: 'const publishing =', reason: 'Publication write invariant; validates unchanged draft references.'},
  ...["published := d->>", 'old_published :=', "WHEN (b->>"].map(lineIncludes => ({file: 'cms/protections.ts', kind: 'sql-state-published', lineIncludes, reason: 'Transactional lifecycle reference and audit writer; not learner visibility.'})),
  {file: 'cms/lifecycle.ts', kind: 'js-state-published-compare', lineIncludes: "merged.state ===", reason: 'Publication write invariant for course/lesson references.'},
  ...["OR d->>", "OR previous->>", "OR b->>"].map(lineIncludes => ({file: 'cms/protections.ts', kind: 'sql-state-published', lineIncludes, reason: 'SQL reference and audit writer state column.'})),
  {file: 'cms/public-routes.ts', kind: 'js-state-published-compare', lineIncludes: "doc._status !== 'published'", reason: 'Public editorial destination projection; independent of learner release.'},
  // content/visibility.ts — OWNER module (canonical decision forms only).
  {
    file: 'content/visibility.ts',
    kind: 'js-state-published-compare',
    lineIncludes: "return state === 'published'",
    reason: 'owner module: canonical pure-predicate state comparison (contentIsVisible)',
  },
  {
    file: 'content/visibility.ts',
    kind: 'payload-state-equals-published',
    lineIncludes: "[descriptor.stateField]: { equals: 'published' }",
    reason: 'owner module: canonical Payload Where state filter (visibilityWhere)',
  },
  {
    file: 'content/visibility.ts',
    kind: 'sql-state-published',
    lineIncludes: "stateColumn, 'state column')} = 'published'",
    reason: 'owner module: canonical SQL state predicate (visibilitySql/publishedStateSql)',
  },

  // collections/course-readiness.ts — WRITE validation (publish transition guard).
  {
    file: 'collections/course-readiness.ts',
    kind: 'js-state-published-compare',
    lineIncludes: "(next?.state ?? previous?.state) === 'published'",
    reason: 'write validation: course publish-transition readiness check (needsPublicationCheck)',
  },
  {
    file: 'collections/course-readiness.ts',
    kind: 'js-state-published-compare',
    lineIncludes: "previous?.state !== 'published'",
    reason: 'write validation: course publish-transition readiness check (needsPublicationCheck)',
  },

  // collections/index.ts — WRITE validation (published-lessons readiness query).
  {
    file: 'collections/index.ts',
    kind: 'payload-state-equals-published',
    lineIncludes: "state: {equals: 'published'}",
    lineIncludesAlso: 'course: {equals: originalDoc.id}',
    reason: 'write validation: Courses beforeChange published-lessons readiness query (not learner visibility)',
  },

  // app/(payload)/admin/_components/lesson-publish-at.tsx — admin badge display.
  {
    file: 'app/(payload)/admin/_components/lesson-publish-at.tsx',
    kind: 'js-state-published-compare',
    lineIncludes: "rowData?.state !== 'published'",
    reason: 'admin UI display: publish-at badge renders only for published lessons (not access/visibility decision)',
  },

  // emails/dry-run.ts — diagnostic after central visibility decision.
  {
    file: 'emails/dry-run.ts',
    kind: 'js-state-published-compare',
    lineIncludes: "lessonInfo.state !== 'published'",
    contextAfterIncludes: 'not a second release/published logic path',
    contextAfterLines: 3,
    reason: 'diagnostic-only: heldReason state diagnosis after central visibility decision returned false (not a second visibility path)',
  },

  // scripts/reschedule-cycle2/planner.mjs — operator/writer precondition checks.
  {
    file: 'scripts/reschedule-cycle2/planner.mjs',
    kind: 'js-state-published-compare',
    lineIncludes: "lesson.state !== 'published'",
    lineIncludesAlso: "fail('LESSON_NOT_PUBLISHED')",
    reason: 'operator/writer precondition: reschedule planner rejects mapping to unpublished lesson (not runtime learner visibility)',
  },
  {
    file: 'scripts/reschedule-cycle2/planner.mjs',
    kind: 'js-state-published-compare',
    lineIncludes: "lesson.state !== 'published'",
    lineIncludesAlso: 'lesson.course_id) !== Number(snapshot.course.id)',
    contextAfterIncludes: 'LESSON_LINK_INVALID',
    contextAfterLines: 3,
    reason: 'operator/writer precondition: reschedule planner validates existing linked lesson is published same-course (not runtime learner visibility)',
  },

  // Reserved staging fixture identity/publication assertions are writer guards,
  // not learner eligibility decisions (runtime continues to use visibility.ts).
  ...["AND c.title='Fixture' AND c.state='published'", "AND l.title='Fixture' AND l.position=1 AND l.state='published'",
    "AND s.title='Fixture' AND s._status='published'", "AND r.status='published' AND r.envelope_provenance=$2",
    "UPDATE courses SET state='published' WHERE id=$1"].map(lineIncludes => ({
    file: 'staging/survey-fixture.ts', kind: 'sql-state-published', lineIncludes,
    reason: 'Gated synthetic fixture writer verifies exact reserved identities and publishes only its newly inserted course; no learner visibility policy.',
  })),
  // staging/pilot-fixture.ts — fixture/bootstrap writer (idempotent publish-state setup).
  {
    file: 'staging/pilot-fixture.ts',
    kind: 'js-state-published-compare',
    lineIncludes: "course.state !== 'published'",
    lineIncludesAlso: "data:{state:'published'}",
    reason: 'staging fixture writer: idempotent publish-state write guard for synthetic course setup (not learner visibility)',
  },

  // staging/video-fixtures.ts — fixture writer guard (pristine published demo video replacement).
  {
    file: 'staging/video-fixtures.ts',
    kind: 'sql-state-published',
    lineIncludes: "course.state = 'published'",
    lineIncludesAlso: "course.format = 'video'",
    contextBeforeIncludes: 'replaceRetiredDemoVideo',
    contextBeforeLines: 20,
    reason: 'staging fixture writer: SQL guard ensures only pristine published demo-video fixture is replaced (not learner visibility)',
  },
]

test('scanner self-test: detects SQL state=published spacing and alias variants', () => {
  const cases = [
    "SELECT * FROM lessons WHERE state = 'published'",
    "SELECT * FROM lessons WHERE state='published'",
    "SELECT * FROM lessons WHERE state   =   'published'",
    "SELECT * FROM lessons l WHERE l.state = 'published'",
    "SELECT * FROM lessons l WHERE l.state='published'",
    "WHERE course.state = 'published'",
    "AND future.state = 'published'",
    "AND future.state\t=\t'published'",
  ]
  for (const src of cases) {
    const matches = scanText(src, 'fixture.sql')
    assert.equal(matches.length, 1, `expected 1 SQL match for: ${src}`)
    assert.equal(matches[0].kind, 'sql-state-published')
  }

  // multiline SQL
  const multiline = "SELECT * FROM lessons l\nWHERE l.state\n  = 'published'\nAND l.course_id = 1"
  const ml = scanText(multiline, 'fixture.sql')
  assert.equal(ml.length, 1)
  assert.equal(ml[0].kind, 'sql-state-published')
  assert.equal(ml[0].line, 3) // match lands on the line containing the = 'published' token
})

test('scanner self-test: detects JS equality/inequality comparisons to published', () => {
  const cases = [
    ["if (row.state === 'published') {}", 'js-state-published-compare'],
    ["if (row.state !== 'published') {}", 'js-state-published-compare'],
    ['if (row.state == "published") {}', 'js-state-published-compare'],
    ['if (row.state != "published") {}', 'js-state-published-compare'],
    ["if ('published' === row.state) {}", 'js-state-published-compare'],
    ["if ('published' !== row.state) {}", 'js-state-published-compare'],
  ]
  for (const [src, kind] of cases) {
    const matches = scanText(src, 'fixture.ts')
    assert.equal(matches.length, 1, `expected 1 JS match for: ${src}`)
    assert.equal(matches[0].kind, kind)
  }

  // multiline JS
  const multiline = "if (lesson.state\n  !== 'published') return false"
  const ml = scanText(multiline, 'fixture.ts')
  assert.equal(ml.length, 1)
  assert.equal(ml[0].kind, 'js-state-published-compare')
})

test('scanner self-test: detects Payload Where equals published filter', () => {
  const src = "where: {and: [{course: {equals: originalDoc.id}}, {state: {equals: 'published'}}]}"
  const matches = scanText(src, 'fixture.ts')
  const where = matches.filter((m) => m.kind === 'payload-state-equals-published')
  assert.equal(where.length, 1)
  assert.equal(where[0].kind, 'payload-state-equals-published')

  // multiline Where
  const multiline = "const where = {\n  state: {\n    equals: 'published',\n  },\n}"
  const ml = scanText(multiline, 'fixture.ts')
  assert.equal(ml.length, 1)
  assert.equal(ml[0].kind, 'payload-state-equals-published')
})

test('scanner regression: retains identical publication checks on the same line', () => {
  const check = "if (row.state === 'published') show(row)"
  const matches = scanText(`${check}; ${check}`, 'fixture.ts')
  assert.equal(matches.length, 2)
})

test('scanner regression: detects quoted Payload operator keys including multiline', () => {
  const cases = [
    'const where = {state: {"equals": "published"}}',
    "const where = {state: {'equals': 'published'}}",
    'const where = {state: {\n  "equals"\n  : "published"\n}}',
    "const where = {state: {\n  'equals'\n  : 'published'\n}}",
  ]
  for (const source of cases) {
    const violations = violationsFor(source, 'fixture.ts')
    assert.equal(violations.length, 1, source)
    assert.equal(violations[0].kind, 'payload-state-equals-published')
  }
})

test('scanner regression: copied diagnostic and readiness exceptions fail elsewhere in the same file', () => {
  const cases = [
    {
      file: 'emails/dry-run.ts',
      source: [
        "} else if (lessonInfo.state !== 'published') {",
        '// not a second release/published logic path',
        "  heldReason = 'lesson is not published'",
        '}',
      ].join('\n'),
    },
    {
      file: 'collections/index.ts',
      source: "where: {and: [{course: {equals: originalDoc.id}}, {state: {equals: 'published'}}]}",
    },
  ]
  for (const {file, source} of cases) {
    assert.equal(violationsFor(source, file).length, 0, 'original exception is allowed')
    const violations = violationsFor(`${source}\n${source}`, file)
    assert.equal(violations.length, 1, `copied exception must fail: ${file}`)
  }
})

test('scanner regression: same-line copy of an allowed exception fails', () => {
  const source = "if (rowData?.state !== 'published' || !cellData) return '—'"
  const file = 'app/(payload)/admin/_components/lesson-publish-at.tsx'
  assert.equal(violationsFor(source, file).length, 0)
  assert.equal(violationsFor(`${source}; ${source}`, file).length, 1)
})

test('scanner self-test: does not flag publication writes/config as visibility decisions', () => {
  const nonDecisions = [
    "data: { state: 'published' }",
    "defaultValue: 'published'",
    "options: [{value:'draft',label:'טיוטה'}, {value:'published',label:'מפורסם'}]",
    "await payload.update({collection:'courses',id: course.id,data:{state:'published'}})",
    "const x = { published: true }",
    "type Lesson = { id: number; position: number; published: boolean }",
    "const summary = { published: true, complete: false }",
    "heldReason = 'lesson is not published'",
    "LESSON_NOT_PUBLISHED: 'mapped lesson is not published'",
    "// comment about published state",
    "return state === 'draft'", // different value
  ]
  for (const src of nonDecisions) {
    const matches = scanText(src, 'fixture.ts')
    assert.deepEqual(matches, [], `must not flag non-decision: ${src}`)
  }
})

test('scanner self-test: comment-only lines are ignored (code is still detected)', () => {
  const comment = " * - `published_state`: state-only membership (`state='published'`)."
  assert.deepEqual(scanText(comment, 'fixture.ts'), [])

  const lineComment = "// if (state === 'published') return true"
  assert.deepEqual(scanText(lineComment, 'fixture.ts'), [])

  // Real code on same line as no comment prefix is detected.
  const code = "  return state === 'published' // canonical"
  const matches = scanText(code, 'fixture.ts')
  assert.equal(matches.length, 1)
  assert.equal(matches[0].kind, 'js-state-published-compare')
})

// Shared by source enforcement and regression fixtures, including occurrence limits.
function classifyMatches(text, file, ruleUseCounts = new Map()) {
  const violations = []
  const allowedMatches = []
  for (const match of scanText(text, file)) {
    const ruleIndex = ALLOWED.findIndex((rule) => ruleMatches(rule, match, text))
    const used = ruleUseCounts.get(ruleIndex) ?? 0
    if (ruleIndex === -1 || used >= 1) {
      violations.push(match)
    } else {
      ruleUseCounts.set(ruleIndex, used + 1)
      allowedMatches.push({ match, rule: ALLOWED[ruleIndex] })
    }
  }
  return { violations, allowedMatches }
}

function violationsFor(text, file) {
  return classifyMatches(text, file).violations
}

test('scanner self-test: allowed exact writer/admin/diagnostic examples pass', () => {
  // Owner module canonical forms.
  assert.deepEqual(violationsFor("  return state === 'published'", 'content/visibility.ts'), [])
  assert.deepEqual(violationsFor("  const published: Where = { [descriptor.stateField]: { equals: 'published' } }", 'content/visibility.ts'), [])
  assert.deepEqual(violationsFor("  return `${alias}.${assertIdent(descriptor.stateColumn, 'state column')} = 'published'`", 'content/visibility.ts'), [])

  // Write validation (course-readiness.ts).
  const readiness = [
    "export function needsPublicationCheck(operation, next, previous) {",
    "  return (next?.state ?? previous?.state) === 'published'",
    "    && (operation === 'create' || previous?.state !== 'published' || (",
    "      next?.format !== undefined && next.format !== previous?.format",
    "    ))",
    "}",
  ].join('\n')
  assert.deepEqual(violationsFor(readiness, 'collections/course-readiness.ts'), [])

  // Write validation (collections/index.ts readiness query) — exact shape.
  const readinessQuery = [
    "      const lessons = await req.payload.find({",
    "        collection: 'lessons', req, overrideAccess: true, depth: 0, limit: 50, page, sort: 'id',",
    "        where: {and: [{course: {equals: originalDoc.id}}, {state: {equals: 'published'}}]},",
    "        select: {youtubeUrl: true, body: true},",
    "      })",
    "      if (hasReadyLesson(format, lessons.docs)) return data",
  ].join('\n')
  assert.deepEqual(violationsFor(readinessQuery, 'collections/index.ts'), [])

  // Admin badge display.
  assert.deepEqual(violationsFor("  if (rowData?.state !== 'published' || !cellData) return '—'", 'app/(payload)/admin/_components/lesson-publish-at.tsx'), [])

  // Diagnostic after central visibility decision.
  const dryRun = [
    "      if (lessonInfo !== undefined && lessonInfo.course === courseId && contentIsVisible(lessonContent, { state: lessonInfo.state, publishAt: lessonInfo.publishAt }, new Date(), systemViewer)) {",
    "        delivery = 'ready'",
    "      } else if (lessonInfo.state !== 'published') {",
    "        // Exact diagnosis exception: state-only reason reported AFTER the canonical visibility",
    "        // decision above returned false; not a second release/published logic path.",
    "        heldReason = 'lesson is not published'",
    "      }",
  ].join('\n')
  assert.deepEqual(violationsFor(dryRun, 'emails/dry-run.ts'), [])

  // Operator/writer precondition checks.
  assert.deepEqual(
    violationsFor("      if (lesson.state !== 'published') fail('LESSON_NOT_PUBLISHED')", 'scripts/reschedule-cycle2/planner.mjs'),
    [],
  )
  const plannerExisting = [
    "      const lesson = (snapshot.lessons ?? []).find(item => Number(item.id) === oldLink)",
    "      if (!lesson || Number(lesson.course_id) !== Number(snapshot.course.id) || lesson.state !== 'published') {",
    "        findings.push({code: 'LESSON_LINK_INVALID', message: `${dayKey} existing link is not a published same-course lesson; apply blocked`})",
    "        blocked = true",
    "      }",
  ].join('\n')
  assert.deepEqual(violationsFor(plannerExisting, 'scripts/reschedule-cycle2/planner.mjs'), [])

  // Staging fixture writers.
  assert.deepEqual(
    violationsFor("    if (course.state !== 'published') await payload.update({collection:'courses',id:course.id,data:{state:'published'}})", 'staging/pilot-fixture.ts'),
    [],
  )
  const videoFixture = [
    "export async function replaceRetiredDemoVideo(payload: Payload, courseId: number) {",
    "  // One atomic compare-and-set: a unique, otherwise pristine staging fixture only.",
    "  const { rowCount } = await payload.db.pool.query(`",
    "    UPDATE lessons AS lesson",
    "    SET youtube_url = $1, updated_at = CURRENT_TIMESTAMP",
    "    WHERE lesson.course_id = $2 AND lesson.position = $3 AND lesson.title = $4",
    "      AND lesson.youtube_url = $5 AND lesson.body IS NULL AND lesson.attachment_id IS NULL",
    "      AND EXISTS (SELECT 1 FROM courses AS course WHERE course.id = $2",
    "        AND course.format = 'video' AND course.state = 'published')",
    "      AND (SELECT count(*) FROM courses WHERE title = $6) = 1",
    "  `, [youtubeWatch(nextVideo), courseId, position, title, retired, demoVideoTitle, demoVideoDescription])",
    "  return rowCount === 1",
    "}",
  ].join('\n')
  assert.deepEqual(violationsFor(videoFixture, 'staging/video-fixtures.ts'), [])
})

test('scanner self-test: adding an inline learner check next to a legitimate exception still fails', () => {
  // A file that already contains a legitimate diagnostic exception gets a new ad-hoc check.
  const fixture = [
    "      if (lessonInfo !== undefined && lessonInfo.course === courseId && contentIsVisible(lessonContent, { state: lessonInfo.state, publishAt: lessonInfo.publishAt }, new Date(), systemViewer)) {",
    "        delivery = 'ready'",
    "      } else if (lessonInfo.state !== 'published') {",
    "        // Exact diagnosis exception: state-only reason reported AFTER the canonical visibility",
    "        // decision above returned false; not a second release/published logic path.",
    "        heldReason = 'lesson is not published'",
    "      }",
    "      // NEW ad-hoc learner check wrongly added to the same file:",
    "      if (lesson.state === 'published') showLesson(lesson)",
  ].join('\n')
  const matches = scanText(fixture, 'emails/dry-run.ts')
  const violations = violationsFor(fixture, 'emails/dry-run.ts')
  assert.equal(matches.length, 2)
  assert.equal(violations.length, 1)
  assert.match(violations[0].lineText, /showLesson/)
  assert.equal(violations[0].line, 9)
})

test('scanner self-test: inline learner check in collections/index.ts is not allowed by readiness exception', () => {
  const fixture = [
    "      const lessons = await req.payload.find({",
    "        collection: 'lessons', req, overrideAccess: true, depth: 0, limit: 50, page, sort: 'id',",
    "        where: {and: [{course: {equals: originalDoc.id}}, {state: {equals: 'published'}}]},",
    "        select: {youtubeUrl: true, body: true},",
    "      })",
    "      if (hasReadyLesson(format, lessons.docs)) return data",
    "      // bad: new inline learner visibility filter added later in same file",
    "      const published = await req.payload.find({ collection: 'lessons', where: { state: { equals: 'published' } } })",
  ].join('\n')
  const matches = scanText(fixture, 'collections/index.ts')
  const violations = violationsFor(fixture, 'collections/index.ts')
  assert.equal(matches.length, 2)
  assert.equal(violations.length, 1)
  assert.match(violations[0].lineText, /const published = await req\.payload\.find/)
  assert.equal(violations[0].kind, 'payload-state-equals-published')
})

test('scanner self-test: non-owner module cannot use owner-only canonical snippets as cover', () => {
  const src = "  return state === 'published'"
  const violations = violationsFor(src, 'progress/some-file.ts')
  assert.equal(violations.length, 1)
  assert.equal(violations[0].file, 'progress/some-file.ts')
})

test('real source: no ad-hoc publication visibility decisions outside content/visibility.ts owner', () => {
  const files = walk(REPO)
  const scanned = []
  const violations = []
  const allowedMatches = []
  const ruleUseCounts = new Map(ALLOWED.map((_r, i) => [i, 0]))

  for (const { full, rel } of files) {
    if (SKIP_PATH_PREFIXES.some((p) => rel.startsWith(p))) continue
    if (SKIP_FILES.has(rel)) continue
    let text
    try {
      text = fs.readFileSync(full, 'utf8')
    } catch {
      continue
    }
    scanned.push(rel)
    const classified = classifyMatches(text, rel, ruleUseCounts)
    violations.push(...classified.violations)
    allowedMatches.push(...classified.allowedMatches)
  }

  const stale = []
  for (let i = 0; i < ALLOWED.length; i++) {
    if (ruleUseCounts.get(i) === 0) stale.push(ALLOWED[i])
  }

  // Non-silent: guard must actually scan real source and validate known exceptions.
  assert.ok(scanned.length > 50, `guard scanned too few source files (${scanned.length}); scan may be broken`)
  assert.ok(allowedMatches.length >= 10, `guard validated too few known exceptions (${allowedMatches.length}); scan may be broken`)

  assert.deepEqual(
    violations.map((v) => ({ file: v.file, line: v.line, kind: v.kind, reason: v.reason })),
    [],
    `Ad-hoc publication visibility decisions found. Move to content/visibility.ts or document a precise independent exception with reason:\n${formatViolations(violations)}`,
  )

  assert.deepEqual(
    stale.map((r) => ({ file: r.file, kind: r.kind, reason: r.reason })),
    [],
    `Stale allowlist entries (remove or update):\n${stale.map((r) => `- ${r.file} [${r.kind}] ${r.reason}`).join('\n')}`,
  )
})

test('scanner excludes only numbered waitlist build caches', () => {
  assert.ok(/^\.next-proof-waitlist-[0-9]+$/.test('.next-proof-waitlist-8945'))
  assert.equal(/^\.next-proof-waitlist-[0-9]+$/.test('waitlist'),false)
})
