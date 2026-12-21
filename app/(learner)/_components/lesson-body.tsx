'use client'

import {cloneElement, isValidElement, type ReactNode} from 'react'
import {publicLinkProps} from '../../../site/link-policy'
import Box from '@mui/material/Box'
import { RichText, type JSXConvertersFunction, type JSXConverter } from '@payloadcms/richtext-lexical/react'
import type { SerializedLinkNode, SerializedAutoLinkNode } from '@payloadcms/richtext-lexical'
import type { Lesson } from '../../../payload-types'
import { isYouTubeHref, lessonBody } from './lesson-presentation'
import { readingTextStyles, lessonRichTextStyles } from './reading-text'

const converters: JSXConvertersFunction = ({ defaultConverters }) => {
  const wrap = (): JSXConverter<SerializedLinkNode | SerializedAutoLinkNode> => function LessonLink(args) {
    if (isYouTubeHref(args.node.fields.url ?? '')) return <>{args.nodesToJSX({ nodes: args.node.children })}</>
    let rendered: ReactNode
    if (args.node.type === 'link') {
      const original = defaultConverters.link
      rendered = typeof original === 'function' ? original({...args, node: args.node}) : original
    } else {
      const original = defaultConverters.autolink
      rendered = typeof original === 'function' ? original({...args, node: args.node}) : original
    }
    if (isValidElement<{href?: string; rel?: string}>(rendered) && rendered.type === 'a') {
      return cloneElement(rendered, publicLinkProps(rendered.props.href, rendered.props.rel))
    }
    return rendered
  }
  return { ...defaultConverters, link: wrap(), autolink: wrap() }
}

/** One intrinsic-height presentation for video and written lesson content. */
export function LessonBody({ body, afterMedia = false, framed = false }: { framed?: boolean; body: Lesson['body']; afterMedia?: boolean }) {
  const data = lessonBody(body)
  if (!data) return null
  return <Box component="article" data-lesson-body sx={{
    mt: afterMedia ? 'var(--s-4)' : 0, px: { xs: 'var(--s-4)', sm: 'var(--s-5)' }, py: 0,
    minWidth: 0, maxWidth: 'var(--reading)', overflowWrap: 'anywhere',
    '--ink': 'var(--on-night)', '--ink-muted': 'var(--on-night-muted)',
    ...(framed ? { py: { xs: 'var(--s-5)', sm: 'var(--s-6)' }, border: '1px solid var(--line-paper)', borderRadius: 'var(--r-md)', bgcolor: 'var(--paper-2)',
      '[data-dark] &': { bgcolor: 'var(--night-2)', borderColor: 'var(--line)' } } : {}),
    ...readingTextStyles, ...lessonRichTextStyles,
    '& .payload-richtext > :first-child': { mt: '0 !important' },
    '& .payload-richtext > :last-child': { mb: '0 !important' },
    '& pre': { whiteSpace: 'pre-wrap' }, '& img': { maxWidth: '100%', height: 'auto' },
  }}>
    <RichText data={data} converters={converters} />
  </Box>
}
