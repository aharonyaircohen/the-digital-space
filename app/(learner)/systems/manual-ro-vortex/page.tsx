import Box from '@mui/material/Box'
import Link from '@mui/material/Link'
import Typography from '@mui/material/Typography'
import { inlineParts, manualBlocks, manualTitle } from '../../../../content/manual-system'
import { PageHeading, PortalFrame } from '../../_components/portal-frame'

export const metadata = { title: manualTitle }

function Inline({ text }: { text: string }) {
  return inlineParts(text).map((part, index) => part.href
    ? <Link key={index} href={part.href} sx={{ color: 'inherit', overflowWrap: 'anywhere' }}>{part.text}</Link>
    : part.text)
}

export default function ManualSystem() {
  return <PortalFrame publicPreview>
    <Box component="article" sx={{ maxWidth: '70ch', color: 'var(--on-night)', '& li': { mb: 1.5 }, '& ol, & ul': { paddingInlineStart: 3 } }}>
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
