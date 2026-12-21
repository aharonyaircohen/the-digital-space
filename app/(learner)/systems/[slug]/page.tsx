import {contentIsVisible, siteSystemContent, systemViewer} from '../../../../content/visibility'
import {publicSystemContent} from '../../../../content/public-system-content'
import {manualDemoPhoto} from '../../../../content/manual-system-media'
import {notFound} from 'next/navigation'
import {loadSiteSystem} from '../../../../site/data'
import {metadataForContent} from '../../../../site/seo'
import {PortalFrame} from '../../_components/portal-frame'
import {SystemDetail} from '../../../../site/system-detail'
import '../../../../site/system-detail.css'

type Props = {params: Promise<{slug: string}>}

async function requestedSystem(params: Props['params']) {
  const {slug} = await params
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) notFound()
  const system = await loadSiteSystem(slug)
  if (!system?.article || !contentIsVisible(siteSystemContent, {...system}, new Date(), systemViewer)) notFound()
  return {system: publicSystemContent(slug, system), slug}
}

export async function generateMetadata({params}: Props) {
  const {system, slug} = await requestedSystem(params)
  return metadataForContent({path: `/systems/${slug}`, title: system.title, seo: system.seo,
    description: system.description, publicBody: system.article,
    image: system.image ? {url: system.image, alt: system.imageAlt || undefined,
      ...(slug === 'manual-ro-vortex' ? {width: manualDemoPhoto.width, height: manualDemoPhoto.height} : {})} : undefined})
}

export default async function SystemPage({params}: Props) {
  const {system, slug} = await requestedSystem(params)
  return <PortalFrame publicPreview variant="system-detail">
    <SystemDetail article={system.article!} slug={slug} title={system.title} hero={slug === 'manual-ro-vortex' ? {...manualDemoPhoto, src: system.image!, alt: system.imageAlt || manualDemoPhoto.alt} : undefined} />
  </PortalFrame>
}
