// Brand pages from the approved 2026-12-17 staging audit. Read-only navigation.
'use strict'
const PUBLIC = [
  ['home', '/'], ['about', '/about'], ['courses', '/courses'], ['masa', '/courses/masa-banishima'],
  ['water', '/water'], ['systems', '/systems'], ['systems-manual', '/systems/manual-ro-vortex'],
  ['articles', '/articles'], ...[5007, 4961, 4667, 1592, 1176].map(id => ['article-' + id, '/articles/' + id]),
  ['login', '/login'], ['login-test', '/login/test'], ['notfound', '/nope-xyz'],
]
const LEARNER = [
  ['learner-home', '/'], ['learn', '/learn'], ['account', '/account'],
  ['course-2', '/learn/2'], ['survey-2', '/learn/2/survey'], ['course-4', '/learn/4'],
  ['lesson-4-10', '/learn/4/10'], ['learner-masa', '/courses/masa-banishima'],
]
// Additional GET-only templates/aliases beyond the original visual audit.
const ADDITIONAL = [
  {key: 'home-alias', route: '/home', expectedPaths: ['/']},
  {key: 'overview-alias', route: '/courses/masa-banishima/overview', expectedPaths: ['/courses/masa-banishima']},
  {key: 'consent', auth: true, route: '/courses/masa-banishima/consent', expectedPaths: ['/courses/masa-banishima/consent', '/courses/masa-banishima/screening', '/courses/masa-banishima', '/login']},
  {key: 'screening', route: '/courses/masa-banishima/screening', expectedPaths: ['/courses/masa-banishima/screening', '/courses/masa-banishima']},
  {key: 'screening-stop', route: '/courses/masa-banishima/screening/stop', expectedPaths: ['/courses/masa-banishima/screening/stop', '/courses/masa-banishima']},
  {key: 'welcome', route: '/courses/masa-banishima/welcome'},
  {key: 'purchase-thanks', route: '/purchase/thanks', auth: true},
  {key: 'interest', route: '/courses/masa-banishima/interest', expectedStatuses: [200, 404]},
]
const PAGES = [...ADDITIONAL.map(page => ({auth: false, ...page})), ...PUBLIC.map(([key, route]) => ({key, route, auth: false})),
  ...LEARNER.map(([key, route]) => ({key, route, auth: true}))]
const WIDTHS = [390, 768, 1280]
const THEMES = ['light', 'dark']
function matrix() {
  return PAGES.flatMap(page => WIDTHS.flatMap(width => THEMES.map(theme =>
    ({...page, width, height: width === 390 ? 844 : 900, theme, file: `${page.key}-${width}-${theme}.png`}))))
}
// Every page.tsx template is accounted for. A new template fails the contract
// until its real route or an explicit environment restriction is added here.
const ROUTE_COVERAGE = {
  '(learner)/about/page.tsx': 'about',
  '(learner)/page.tsx': 'home', '(learner)/home/page.tsx': 'home-alias',
  '(learner)/[...sitePath]/page.tsx': 'courses',
  '(learner)/water/page.tsx': 'water', '(learner)/systems/page.tsx': 'systems',
  '(learner)/systems/[slug]/page.tsx': 'systems-manual',
  '(learner)/articles/page.tsx': 'articles', '(learner)/articles/[id]/page.tsx': 'article-5007',
  '(learner)/login/page.tsx': 'login', '(learner)/login/test/page.tsx': 'login-test',
  '(learner)/learn/page.tsx': 'learn', '(learner)/account/page.tsx': 'account',
  '(learner)/learn/[courseId]/page.tsx': 'course-4',
  '(learner)/learn/[courseId]/[lessonId]/page.tsx': 'lesson-4-10',
  '(learner)/learn/[courseId]/survey/page.tsx': 'survey-2',
  '(learner)/purchase/thanks/page.tsx': 'purchase-thanks',
  '(learner)/courses/masa-banishima/overview/page.tsx': 'overview-alias',
  '(landing)/courses/masa-banishima/page.tsx': 'masa',
  '(landing)/courses/masa-banishima/consent/page.tsx': 'consent',
  '(landing)/courses/masa-banishima/screening/page.tsx': 'screening',
  '(landing)/courses/masa-banishima/screening/stop/page.tsx': 'screening-stop',
  '(landing)/courses/masa-banishima/welcome/page.tsx': 'welcome',
  '(landing)/courses/[slug]/interest/page.tsx': 'interest',
}
const ENVIRONMENT_RESTRICTIONS = {
  '(landing)/courses/masa-banishima/payment-simulation/page.tsx': 'Explicit simulation capability and test learner required; dedicated local payment-simulation.cjs captures consent, payment outcomes and interaction states.',
  '(landing)/payment-simulation/[intentId]/page.tsx': 'Owned simulated intent and explicit staging/local capability required; dedicated local payment-simulation.cjs captures all widths/themes and outcomes.',
  '(landing)/courses/chronic-dehydration/enroll/page.tsx': 'Staging-only tasks76 draft; capture using chronic-dehydration-open.cjs with the existing Google QA seam and run-owned identities.',
  '(landing)/courses/[slug]/waitlist/page.tsx': 'Issue-31 synthetic fixtures only; feature and exact reporting-exclusion gates must pass. Capture using the dedicated waitlist QA scenario on an owned disposable database.',
  '(landing)/courses/[slug]/page.tsx': 'Synthetic Phase 4 course only; capture with ops/qa/cms-phase4-checkout.cjs on an owned disposable database.',
  '(landing)/courses/[slug]/consent/page.tsx': 'Synthetic Phase 4 course only; capture with ops/qa/cms-phase4-checkout.cjs on an owned disposable database.',
  '(landing)/courses/[slug]/welcome/page.tsx': 'Synthetic Phase 4 course only; capture with ops/qa/cms-phase4-checkout.cjs on an owned disposable database.',
  '(landing)/courses/[slug]/screening/page.tsx': 'Synthetic Phase 4 course only; capture with ops/qa/cms-phase4-checkout.cjs on an owned disposable database.',
  '(landing)/courses/[slug]/screening/stop/page.tsx': 'Synthetic Phase 4 course only; capture with ops/qa/cms-phase4-checkout.cjs on an owned disposable database.',
  '(learner)/surveys/[standaloneSlug]/page.tsx': 'Generic survey routes fail closed before authorized cutover; verify with Phase3 disposable fixtures and the dedicated Phase3 QA steps, never cut over staging for a screenshot.',
  '(payload)/admin/[[...segments]]/page.tsx': 'Separate Payload admin palette and admin-only baseline in visual-baseline-admin.cjs; not a brand page.',
  '(learner)/courses/dmama-haya/page.tsx': 'Synthetic development fixture requires loopback and an explicit fixture flag; unavailable on approved staging.',
  '(learner)/learn/preview/page.tsx': 'Private preview restricted to a different service by requirePrivatePreview; unavailable on approved staging.',
  '(learner)/learn/preview/dmama-haya/page.tsx': 'Synthetic private preview requires a different service; unavailable on approved staging.',
}
module.exports = {PAGES, WIDTHS, THEMES, matrix, ROUTE_COVERAGE, ENVIRONMENT_RESTRICTIONS}

