import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {Window} from 'happy-dom'
import {articleSource, topicForPost} from '../site/articles-source.ts'
import {articleHTML, readArticles, resolveArticleAssets, SiteArticles, SiteArticleMedia, validArticleSourceId} from '../site/articles.ts'
import {seedArticles} from '../site/articles-seed.ts'
import {buildConfig} from 'payload'
import {postgresAdapter} from '@payloadcms/db-postgres'
import {configToSchema} from '@payloadcms/graphql'
import {assertValidSchema} from 'graphql'

const sources = articleSource()
const hashes = JSON.parse(readFileSync(new URL('../content/articles/sha256.json', import.meta.url), 'utf8'))
function text(html) {
  const w = new Window()
  w.document.body.innerHTML = html
  w.document.querySelectorAll('style,script').forEach(n => n.remove())
  const value = w.document.body.textContent
  w.happyDOM.abort()
  return value
}
test('all 29 approved sources, including 4564, retain exact source bytes and every rendered text character', () => {
  assert.equal(sources.length, 29)
  assert.equal(sources.find(s => s.post.wordpress_id === 4564).title, 'טבלה מורחבת — השקט הפנימי')
  const counts = {}
  for (const s of sources) {
    assert.equal(createHash('sha256').update(s.html).digest('hex'), hashes[s.post.path], 'Frozen HTML source ' + s.post.wordpress_id)
    // No whitespace trimming, normalization, or word replacements.
    assert.equal(text(articleHTML(s.html)), text(s.html), 'Exact article DOM text ' + s.post.wordpress_id)
    counts[s.topic] = (counts[s.topic] || 0) + 1
  }
  assert.deepEqual(counts, {'מים': 13, 'תזונה': 3, 'תודעה': 11, 'בריאות': 2})
})
test('topicForPost preserves explicit-topic, normalization and precedence rules', () => {
  assert.equal(topicForPost({wordpress_id: 1, title: 'מים', display_topic: 'בריאות'}), 'בריאות')
  assert.equal(topicForPost({wordpress_id: 4564}), 'תודעה')
  assert.equal(topicForPost({wordpress_id: 1, title: 'מֶלַח ומים'}), 'תזונה')
  assert.equal(topicForPost({wordpress_id: 1, title: 'שקט פנימי ומים'}), 'תודעה')
})
test('rendering removes active HTML and rewrites imported media without changing its text', () => {
  const html = articleHTML('<p onclick="alert(1)">שלום<a href="javascript:alert(1)">מים</a></p><img src="media/a.png"><script>alert(1)</script><iframe src="https://evil.invalid"></iframe>', {'media/a.png': '/safe.png'})
  assert.doesNotMatch(html, /onclick|javascript|script|iframe/)
  assert.match(html, /src="\/safe.png"/)
  assert.equal(text(html), 'שלוםמים')
})
test('public article attachments accept exported PDFs and rewrite their relative links', () => {
  assert.ok(SiteArticleMedia.upload.mimeTypes.includes('application/pdf'))
  for (const s of sources) {
    const assets = Object.fromEntries(s.metadata.media.flatMap(m => [[m.file, '/stored/' + m.file], ['./' + m.file, '/stored/' + m.file]]))
    const html = articleHTML(s.html, assets)
    assert.doesNotMatch(html, /(?:href|src)="\.\/media\//, 'Every local attachment is mapped ' + s.post.wordpress_id)
    assert.equal(text(html), text(s.html))
  }
})
test('native draft/publish and admin-only writing use the shared access boundary', () => {
  for (const c of [SiteArticles, SiteArticleMedia]) {
    for (const user of [null, {role: 'learner'}, {role: 'admin', disabled: true}]) assert.equal(c.access.create({req: {user}}), false)
    assert.equal(c.access.create({req: {user: {role: 'admin'}}}), true)
    assert.equal(c.access.delete(), false)
  }
  assert.deepEqual(SiteArticles.access.read({req: {}}), {and: [{_status: {equals: 'published'}}, {archivedAt: {exists: false}}]})
  assert.equal(SiteArticles.versions.drafts, true)
  assert.deepEqual(SiteArticleMedia.access.read({req: {}}), {and: [{archivedAt: {exists: false}}, {unlisted: {not_equals: true}}]})
})
test('Hebrew categories do not invalidate the application GraphQL schema', async () => {
  const config = await buildConfig({secret: 'owned-loopback-schema-fixture-0123456789',
    db: postgresAdapter({pool: {connectionString: 'postgres://fixture:fixture@127.0.0.1:55991/fixture'}}),
    collections: [SiteArticles, SiteArticleMedia], typescript: {autoGenerate: false}})
  const {schema} = configToSchema(config)
  assert.doesNotThrow(() => assertValidSchema(schema))
  assert.equal(SiteArticles.graphQL, false)
})
test('metadata updates preserve immutable seed recovery identity', async () => {
  const hook = SiteArticleMedia.hooks.beforeChange[0]
  const originalDoc = {id: 42, sourceKey: 'fixture', sourceHash: 'original-hash', filename: 'original.png'}
  const data = await hook({data: {archiveReason: 'Fixture'}, originalDoc, operation: 'update', req: {payload: {}}})
  assert.notEqual(data.sourceHash, null)
  assert.equal(originalDoc.sourceHash, 'original-hash')
  await assert.rejects(hook({data: {sourceHash: null}, originalDoc, operation: 'update', req: {payload: {}}}), /immutable/)
})
test('stable imported media IDs resolve replacement image/PDF URLs without updating article data', async () => {
  const assets = {'./media/source.pdf': 42, './media/source.png': 43}
  const before = structuredClone(assets)
  let suffix = 'original'
  const payload = {find: async query => {
    assert.equal(query.collection, 'site-article-media')
    assert.equal(query.overrideAccess, false)
    assert.deepEqual(query.where, {id: {in: [42, 43]}})
    return {docs: [{id: 42, url: '/' + suffix + '.pdf'}, {id: 43, url: '/' + suffix + '.png'}]}
  }}
  assert.deepEqual(await resolveArticleAssets(payload, assets), {'./media/source.pdf': '/original.pdf', './media/source.png': '/original.png'})
  suffix = 'replacement'
  const html = articleHTML('<a href="./media/source.pdf">PDF</a><img src="./media/source.png">', await resolveArticleAssets(payload, assets))
  assert.match(html, /href="\/replacement.pdf"/)
  assert.match(html, /src="\/replacement.png"/)
  assert.deepEqual(assets, before)
})
test('permanent identities match public route constraints even when saving drafts', () => {
  const field = SiteArticles.fields.find(f => f.name === 'sourceId')
  for (const id of [1.5, 0, -1, 10_000_000_000, NaN, undefined]) {
    assert.equal(validArticleSourceId(id), false)
    assert.notEqual(field.validate(id), true)
    assert.throws(() => field.hooks.beforeChange[0]({value: id}), /Invalid/)
  }
  for (const id of [1, 4564, 9_999_999_999]) assert.equal(field.validate(id), true)
  assert.throws(() => field.hooks.beforeChange[0]({value: 2, originalDoc: {sourceId: 1}}), /cannot change/)
})
test('public listing always honors published-only access and category selection', async () => {
  let query
  await readArticles({find: async q => {query = q; return {docs: []}}}, 'מים')
  assert.equal(query.overrideAccess, false)
  assert.equal(query.draft, false)
  assert.deepEqual(query.where, {topic: {equals: 'מים'}})
})
test('seed preserves exact HTML/date, inserts once, and never overwrites editor content or pending drafts', async () => {
  const rows = [], writes = []
  const payload = {
    async find({collection, where}) {
      const [key, {equals}] = Object.entries(where)[0]
      const docs = rows.filter(r => r.collection === collection && r[key] === equals)
      return {docs, totalDocs: docs.length}
    },
    async create({collection, data, file}) {
      const doc = {collection, ...data, id: rows.length + 1, ...(file ? {url: '/images/' + file.name} : {})}
      rows.push(doc); writes.push(doc); return doc
    },
    async update() {assert.fail('Never update existing articles')},
    async delete() {assert.fail('Never delete')},
  }
  await seedArticles(payload)
  assert.equal(rows.filter(r => r.collection === 'site-articles').length, 29)
  assert.equal(rows.filter(r => r.collection === 'site-article-media').length, 42)
  for (const s of sources) {
    const a = rows.find(r => r.collection === 'site-articles' && r.sourceId === s.post.wordpress_id)
    assert.equal(a.body, s.html)
    assert.equal(a.publishedAt.slice(0, 10), s.metadata.published_at.slice(0, 10))
    assert.ok(a.hero)
    a.body = 'Editor changed body'; a._status = 'draft'
  }
  const before = structuredClone(rows)
  await seedArticles(payload)
  assert.deepEqual(rows, before)
  assert.equal(writes.length, 71)
})

test('each sanitized table has its own labelled keyboard-scroll container without text changes', () => {
  for (const source of sources) {
    const w = new Window()
    w.document.body.innerHTML = articleHTML(source.html)
    const tables = [...w.document.querySelectorAll('table')]
    assert.equal(w.document.querySelectorAll('.article-table-scroll').length, tables.length)
    for (const table of tables) {
      assert.equal(table.parentElement.className, 'article-table-scroll')
      assert.equal(table.parentElement.getAttribute('tabindex'), '0')
      assert.equal(table.parentElement.getAttribute('role'), 'region')
      assert.equal(table.parentElement.getAttribute('aria-labelledby'), 'article-title')
    }
    w.happyDOM.abort()
  }
})

test('all imported article outlines have one page title and no skipped heading levels', () => {
  for (const source of sources) {
    const w = new Window()
    w.document.body.innerHTML = '<h1>Title</h1>' + articleHTML(source.html)
    assert.equal(w.document.querySelectorAll('h1').length, 1, String(source.post.wordpress_id))
    let previous = 1
    for (const heading of w.document.querySelectorAll('h2,h3,h4,h5,h6')) {
      const level = Number(heading.tagName.slice(1))
      assert.ok(level <= previous + 1, `Ordered outline ${source.post.wordpress_id}`)
      previous = level
    }
    w.happyDOM.abort()
  }
  assert.equal(articleHTML('<h3>A</h3><h6>B</h6><h1>C</h1>'), '<h2>A</h2><h3>B</h3><h2>C</h2>')
  assert.equal(articleHTML('<p>No headings</p>'), '<p>No headings</p>')
})
