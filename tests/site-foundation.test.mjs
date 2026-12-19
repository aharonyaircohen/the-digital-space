import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {SitePages, SiteMenus, SiteSystems, siteAdmin, publishedSiteRead, catalogFields} from '../site/collections.ts'
import {validPagePath, validSiteLink, validPublicImage, hasForbiddenCopy, forbiddenWords, sectionTypes} from '../site/validation.ts'

test('public CMS access only exposes published documents; disabled admins cannot edit', () => {
  for (const user of [null, {role: 'learner'}, {role: 'admin', disabled: true}]) {
    assert.equal(siteAdmin({req: {user}}), false)
    assert.deepEqual(publishedSiteRead({req: {user}}), {and: [{_status: {equals: 'published'}}, {archivedAt: {exists: false}}]})
  }
  assert.equal(siteAdmin({req: {user: {role: 'admin'}}}), true)
  assert.equal(publishedSiteRead({req: {user: {role: 'admin'}}}), true)
  for (const collection of [SitePages, SiteMenus, SiteSystems]) {
    assert.equal(collection.versions.drafts, true)
    assert.equal(collection.access.delete(), false)
    assert.equal(collection.access.readVersions, siteAdmin)
  }
})

test('permanent paths reject reserved routes and malformed URLs', () => {
  for (const path of ['/', '/water', '/courses', '/systems/manual-ro-vortex']) assert.equal(validPagePath(path), true)
  for (const path of ['/site/updates', '/admin', '/admin/users', '/learn/1', '/account', '/api/health', '//evil.test', '/Water', '/a?b=1', '/auth/google']) assert.notEqual(validPagePath(path), true)
  for (const path of ['/courses/masa-banishima', '#explore', '/login?next=%2Flearn']) assert.equal(validSiteLink(path), true)
  for (const path of ['javascript:alert(1)', '//evil.test', 'https://evil.test', '/a\\b', '<script>']) assert.notEqual(validSiteLink(path), true)
})

test('marketing images cannot reference private uploads or unexpected hosts', () => {
  assert.equal(validPublicImage('https://images.unsplash.com/photo-example?w=1000'), true)
  for (const path of ['/admin/api/media/file/private.png', 'http://images.unsplash.com/a', 'https://images.unsplash.com.evil.test/a', 'https://user@images.unsplash.com/a']) assert.notEqual(validPublicImage(path), true)
})

test('all section types are fixed and forbidden copy is rejected recursively', () => {
  assert.deepEqual(sectionTypes, ['hero', 'cards', 'steps', 'stats', 'faq', 'cta', 'richText'])
  for (const word of forbiddenWords) {
    assert.equal(hasForbiddenCopy({sections: [{entries: [{body: word}]}]}), true)
    assert.throws(() => SitePages.hooks.beforeValidate[0]({data: {title: word}}), /restricted/)
  }
  assert.equal(hasForbiddenCopy({title: 'דממה חיה'}), false)
})

test('migration is additive and reuses courses without changing protected rows', () => {
  const migration = readFileSync(new URL('../migrations/20261215_190000_site_foundation.ts', import.meta.url), 'utf8').split('export async function down')[0]
  assert.doesNotMatch(migration, /^(?:UPDATE|DELETE|DROP|TRUNCATE)\s/im)
  assert.doesNotMatch(migration, /CREATE TABLE "courses"/)
  assert.match(migration, /ALTER TABLE "courses" ADD COLUMN "catalog_/)
  for (const table of ['site_pages', '_site_pages_v', 'site_menus', '_site_menus_v', 'site_systems', '_site_systems_v']) assert.ok(migration.includes(`CREATE TABLE "${table}"`))
  assert.equal(catalogFields.length, 1)
})
