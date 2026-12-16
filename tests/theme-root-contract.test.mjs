import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { themePrePaintScript } from '../app/_theme/persistence.ts'
import { unsubscribePageResponse } from '../app/emails/unsubscribe/view.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

function createBrowser({ url = 'http://localhost/learn', cookie = '', prefersDark = false } = {}) {
  const attributes = new Map()
  const documentElement = {
    style: { colorScheme: '' },
    setAttribute(name, value) { attributes.set(name, String(value)) },
    removeAttribute(name) { attributes.delete(name) },
    getAttribute(name) { return attributes.has(name) ? attributes.get(name) : null },
    hasAttribute(name) { return attributes.has(name) },
  }
  const storageMap = new Map()
  const jar = new Map()
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    const name = part.slice(0, eq).trim()
    if (name) jar.set(name, part.slice(eq + 1).trim())
  }
  const localStorage = {
    getItem(key) { return storageMap.has(key) ? storageMap.get(key) : null },
    setItem(key, value) { storageMap.set(key, String(value)) },
  }
  const document = {
    documentElement,
    get cookie() { return [...jar].map(([name, value]) => `${name}=${value}`).join('; ') },
    set cookie(value) {
      const [pair, ...attrs] = value.split(';')
      const eq = pair.indexOf('=')
      const name = pair.slice(0, eq).trim()
      const encoded = pair.slice(eq + 1).trim()
      if (/max-age=0/i.test(attrs.join(';'))) jar.delete(name)
      else jar.set(name, encoded)
    },
  }
  const window = {
    location: new URL(url),
    localStorage,
    matchMedia: query => ({ matches: prefersDark && query === '(prefers-color-scheme: dark)', addEventListener() {}, addListener() {} }),
  }
  return {
    documentElement,
    run(script = themePrePaintScript) { vm.runInNewContext(script, { window, document }) },
  }
}

function painted(browser) {
  return {
    light: browser.documentElement.hasAttribute('data-light'),
    dark: browser.documentElement.hasAttribute('data-dark'),
    colorScheme: browser.documentElement.style.colorScheme,
  }
}

test('non-landing learner root prepaints with the real ThemeInitScript in head before body', () => {
  const layout = source('app/(learner)/layout.tsx')
  assert.match(layout, /import \{ ThemeInitScript \} from '\.\.\/_theme\/theme-init-script'/)
  assert.match(layout, /<head>\s*<BuildShaMeta \/>\s*<ThemeInitScript \/>\s*<\/head>\s*<body>/)
  assert.doesNotMatch(layout, /InitColorSchemeScript|themeModeStorageKey|previewEnabled/)
})

test('landing root prepaints with the real ThemeInitScript in head before body', () => {
  const layout = source('app/(landing)/layout.tsx')
  assert.match(layout, /import \{ ThemeInitScript \} from '\.\.\/_theme\/theme-init-script'/)
  assert.match(layout, /<head>\s*<BuildShaMeta \/>\s*<ThemeInitScript \/>\s*<\/head>\s*<body>/)
  assert.doesNotMatch(layout, /InitColorSchemeScript|themeModeStorageKey|previewEnabled/)
})

test('global roots own full html and prepaint in head before body', () => {
  for (const file of ['app/global-not-found.tsx', 'app/global-error.tsx']) {
    const page = source(file)
    assert.match(page, /import \{ ThemeInitScript \} from '\.\/_theme\/theme-init-script'/, `${file} imports ThemeInitScript`)
    assert.match(page, /<html lang="he" dir="rtl" suppressHydrationWarning>/, `${file} keeps html lang/dir/suppressHydrationWarning`)
    assert.match(page, /<head>\s*<BuildShaMeta \/>\s*<ThemeInitScript \/>\s*<\/head>\s*<body>/, `${file} places prepaint in head before body`)
    assert.doesNotMatch(page, /InitColorSchemeScript|themeModeStorageKey/, `${file} must not use the old MUI init script`)
  }
  const notFound = source('app/global-not-found.tsx')
  assert.match(notFound, /<LearnerTheme>/)
  assert.doesNotMatch(notFound, /previewEnabled/)
  const globalError = source('app/global-error.tsx')
  assert.match(globalError, /import '\.\/tokens\.css'/)
  assert.match(globalError, /import \{ LearnerTheme, LearnerThemeControl \} from '\.\/\(learner\)\/_components\/learner-theme'/)
  assert.match(globalError, /<LearnerThemeControl \/>/)
  assert.doesNotMatch(globalError, /אפשר לנסות שוב/, 'global-error must not contain the added retry paragraph copy')
  assert.match(globalError, /<Stack direction="row"[\s\S]*?<Button[\s\S]*?לנסות שוב[\s\S]*?<\/Button>\s*<LearnerThemeControl \/>[\s\S]*?<\/Stack>/, 'theme control must sit alongside the retry button')
})

test('raw unsubscribe HTML embeds the identical prepaint script before styles', async () => {
  const html = await unsubscribePageResponse({
    title: 'כותרת </script><script>alert(1)',
    lead: 'טקסט </script><script>alert(1)',
    status: 200,
  }).text()
  const scriptTag = `<script>${themePrePaintScript}</script>`
  const scriptIndex = html.indexOf(scriptTag)
  const styleIndex = html.indexOf('<style>')
  assert.ok(scriptIndex > -1, 'unsubscribe HTML contains the real prepaint script')
  assert.ok(styleIndex > -1, 'unsubscribe HTML contains inline styles')
  assert.ok(scriptIndex < styleIndex, 'prepaint script must run before styles paint the page')
  const charsetIndex = html.indexOf('<meta charset="utf-8">')
  assert.ok(charsetIndex > -1, 'unsubscribe HTML declares charset')
  assert.ok(charsetIndex < 1024, 'charset is within the first 1024 bytes')
  assert.ok(charsetIndex < scriptIndex, 'charset must come before script')
  assert.ok(scriptIndex < styleIndex, 'script must come before styles')
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.equal(script, themePrePaintScript, 'embedded script is the exact shared prepaint script')
  assert.equal([...html.matchAll(/<script\b/g)].length, 1, 'only the prepaint script tag exists')
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)/, 'title/lead markers must not break out of markup')
  assert.match(html, /&lt;\/script&gt;&lt;script&gt;alert\(1\)/, 'title/lead markers are escaped')
})

test('raw unsubscribe prepaint keeps explicit dark when OS is light (cookie=dark)', async () => {
  const html = await unsubscribePageResponse({ title: 'כותרת', lead: 'טקסט', status: 200 }).text()
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
  assert.equal(script, themePrePaintScript, 'embedded script is the exact shared prepaint script')

  const browser = createBrowser({ cookie: 'tdspace-theme=dark', prefersDark: false })
  browser.run(script)
  assert.deepEqual(painted(browser), { light: false, dark: true, colorScheme: 'dark' })
})
