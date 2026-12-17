import {readingTextStyles} from '../../_components/reading-text'
import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import Typography from '@mui/material/Typography'
import { inlineParts, parseManual } from '../../../../content/manual-system'
import { PageHeading, PortalFrame } from '../../_components/portal-frame'

import {notFound} from 'next/navigation'
import {loadSiteSystem} from '../../../../site/data'
import {siteOrigin} from '../../../../site/seo'

export async function generateMetadata() {
  const system = await loadSiteSystem('manual-ro-vortex')
  return {
    title: system?.seo?.title || system?.title,
    description: system?.seo?.description || system?.description,
    alternates: {canonical: new URL('/systems/manual-ro-vortex', siteOrigin()).href},
  }
}

function Inline({ text }: { text: string }) {
  return inlineParts(text).map((part, index) => part.href
    ? <Link key={index} href={part.href} sx={{ color: 'inherit', overflowWrap: 'anywhere' }}>{part.text}</Link>
    : part.text)
}

export default async function ManualSystem() {
  const system = await loadSiteSystem('manual-ro-vortex')
  if (!system?.article) notFound()
  const manualBlocks = parseManual(system.article)
  return <PortalFrame publicPreview>
    <Box component="article" sx={{ maxWidth: 'var(--reading)', marginInline: 'auto', ...readingTextStyles, color: 'var(--on-night)', '& li': { mb: 1.5 }, '& ol, & ul': { paddingInlineStart: 3 } }}>
      {manualBlocks.map((block, index) => {
        if (block.kind === 'title') return <PageHeading key={index} title={block.items[0]} />
        if (block.kind === 'heading') return <Typography key={index} component="h2" variant="h2" sx={{ mt: 4, mb: 2 }}>{block.items[0]}</Typography>
        if (block.kind === 'paragraph') return <Typography key={index} sx={{ mb: 2 }}><Inline text={block.items[0]} /></Typography>
        return <Box key={index} component={block.kind === 'ordered' ? 'ol' : 'ul'}>
          {block.items.map((text, item) => <Typography component="li" key={item}><Inline text={text} /></Typography>)}
        </Box>
      })}
    </Box>
  </PortalFrame>
}
