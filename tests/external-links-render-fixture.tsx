import {CourseWaitlistReferral} from '../app/(learner)/_components/course-waitlist-referral'
import {WaitlistForm} from '../app/(landing)/courses/[slug]/waitlist/waitlist-form'
import CourseLanding from '../app/(landing)/courses/[slug]/page'
import {renderToStaticMarkup} from 'react-dom/server'
import {LessonBody} from '../app/(learner)/_components/lesson-body'
import {AdapterFixture} from './external-links-adapter-fixture'
import {BrandFooter} from '../site/brand-footer'
import {SystemDetail} from '../site/system-detail'
import {ContentMenu, SectionRenderer} from '../site/renderer'
import {readFileSync} from 'node:fs'
import {articleHTML} from '../site/articles'
import type {SiteMenu as Menu, SitePage} from '../payload-types'

import {hrefs, richBody} from './external-links-data'
export {hrefs}
export function renderRichBody() { return renderToStaticMarkup(<LessonBody body={richBody()}/>)}
export function renderAdapters(href: string) {
  return renderToStaticMarkup(<AdapterFixture href={href}/>)
}
export function renderManual() {
  return renderToStaticMarkup(<SystemDetail slug="manual-ro-vortex" title="Manual" article={JSON.parse(readFileSync('content/manual-ro-vortex.json','utf8')).markdown} checklist={false}/>)
}
export function renderFixture(articles: {html: string; post: {wordpress_id: number}}[] = []) {
  const sections = [{type: 'hero', primaryLabel: 'external hero', primaryHref: hrefs[0], secondaryLabel: 'internal hero', secondaryHref: '/inside'}, {type: 'cards', entries: [{title: 'external card', href: hrefs[0], linkLabel: 'external'}]}] as SitePage['sections']
  const menu = {links: [{href: '/inside',label: 'inside'}, {href: '#inside', label: 'hash'}, {href: hrefs[0],label: 'outside'}]} as Menu
  return renderToStaticMarkup(<main dir="rtl"><BrandFooter/><ContentMenu menu={menu}/>{sections.map((section,i) => <SectionRenderer key={i} section={section} path="/fixture"/>)}<div id="inside">fixture destination</div><div dangerouslySetInnerHTML={{__html: renderManual()}}/><div dangerouslySetInnerHTML={{__html: renderRichBody()}}/><div dangerouslySetInnerHTML={{__html: renderAdapters(hrefs[0]) + renderAdapters('/inside')}}/>{articles.map(source => <article key={source.post.wordpress_id} className="article-body" dangerouslySetInnerHTML={{__html: articleHTML(source.html)}}/>)}</main>)
}

export async function renderGenericLanding(cta = '/inside') {
  Object.assign(globalThis, {__LINK_FIXTURE_CTA: cta})
  return renderToStaticMarkup(await CourseLanding({params: Promise.resolve({slug: 'link-fixture'})}))
}

export function renderEmphasisCourse(body: Parameters<typeof LessonBody>[0]['body']) {
  return renderToStaticMarkup(<main dir="rtl"><LessonBody body={body} preserveHeadings/></main>)
}

export function renderEmphasisSurfaces(){return renderToStaticMarkup(<><CourseWaitlistReferral/><WaitlistForm slug="fixture" confirmation="**Success**" confirmed/></>)}
