import {contentIsVisible, siteSystemContent, systemViewer} from '../../../../content/visibility'
import {publicSystemArticle} from '../../../../content/public-system-article'
import {notFound} from 'next/navigation'
import {loadSiteSystem} from '../../../../site/data'
import {siteOrigin} from '../../../../site/seo'
import {PortalFrame} from '../../_components/portal-frame'
import {SystemDetail} from '../../../../site/system-detail'
import '../../../../site/system-detail.css'

type Props = {params: Promise<{slug: string}>}

async function requestedSystem(params: Props['params']) {
  const {slug} = await params
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) notFound()
  const system = await loadSiteSystem(slug)
  if (!system?.article || !contentIsVisible(siteSystemContent, {...system}, new Date(), systemViewer)) notFound()
  return {system: {...system, article: publicSystemArticle(slug, system.article)}, slug}
}

export async function generateMetadata({params}: Props) {
  const {system, slug} = await requestedSystem(params)
  return {
    title: system.seo?.title || system.title,
    description: system.seo?.description || system.description,
    alternates: {canonical: new URL(`/systems/${slug}`, siteOrigin()).href},
  }
}

export default async function SystemPage({params}: Props) {
  const {system, slug} = await requestedSystem(params)
  return <PortalFrame publicPreview variant="system-detail">
    <SystemDetail article={system.article!} slug={slug} title={system.title} />
  </PortalFrame>
}
