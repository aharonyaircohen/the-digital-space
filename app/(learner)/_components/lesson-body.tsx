'use client'

import {migrateLexicalGuillemets} from '../../../shared/emphasis-lexical'
import {publicLinkProps} from '../../../site/link-policy'
import Box from '@mui/material/Box'
import { RichText, type JSXConvertersFunction, type JSXConverter } from '@payloadcms/richtext-lexical/react'
import type { SerializedLinkNode, SerializedAutoLinkNode, SerializedTextNode } from '@payloadcms/richtext-lexical'
import type { Lesson } from '../../../payload-types'
import { lessonBody } from './lesson-presentation'
import { readingTextStyles, lessonRichTextStyles } from './reading-text'
import {isRawLinkLabel, resolveLessonLink} from './lesson-link-policy'
import {nodeText, prepareLessonResources, type LessonResource} from './lesson-resources'
import {LessonResourceList} from './lesson-resource-list'

const noninteractiveLink: JSXConverter<SerializedLinkNode | SerializedAutoLinkNode> = ({node, nodesToJSX}) => <>{nodesToJSX({nodes: node.children})}</>

// Lexical text-format bit 1 (bold) renders through the single .text-emphasis
// token instead of <strong>, so migrated guillemet spans inherit their color.
const BOLD_FORMAT = 1

const resourceConverters = (labels?: Readonly<Record<string, string>>): JSXConvertersFunction => ({ defaultConverters }) => {
  const text: JSXConverter<SerializedTextNode> = args => {
    const base = typeof defaultConverters.text === 'function'
      ? defaultConverters.text({...args, node: {...args.node, format: args.node.format & ~BOLD_FORMAT}})
      : args.node.text
    return args.node.format & BOLD_FORMAT ? <span className="text-emphasis">{base}</span> : base
  }
  const link: JSXConverter<SerializedLinkNode | SerializedAutoLinkNode> = ({node, nodesToJSX, converters: inheritedConverters}) => {
    const children = nodesToJSX({nodes: node.children, converters: {...inheritedConverters, link: noninteractiveLink, autolink: noninteractiveLink}})
    // No lesson document-route resolver exists: unresolved references stay text.
    const destination = node.fields?.linkType === 'internal' ? null : resolveLessonLink(node.fields?.url)
    if (!destination) return <>{children}</>
    const label = nodeText(node)
    const rawLabel = isRawLinkLabel(label)
    return <a href={destination.href} {...publicLinkProps(destination.href)}>{labels?.[destination.href] ?? (rawLabel ? <bdi dir="ltr">{destination.hostname}</bdi> : children)}</a>
  }
  return { ...defaultConverters, text, link, autolink: link,
    'lesson-resources': ({node}) => <LessonResourceList resources={(node as unknown as {resources: LessonResource[]}).resources} />,
  }
}

/** One intrinsic-height presentation for video and written lesson content. */
export function LessonBody({ body, title, afterMedia = false, framed = false, resourceLabels, preserveHeadings = false }: { preserveHeadings?: boolean; resourceLabels?: Readonly<Record<string, string>>; title?: string; framed?: boolean; body: Lesson['body']; afterMedia?: boolean }) {
  const projected = body ? migrateLexicalGuillemets(body).body as Lesson['body'] : body
  const data = lessonBody(projected, preserveHeadings ? undefined : title)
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
    <RichText data={prepareLessonResources(data, resourceLabels)} converters={resourceConverters(resourceLabels)} />
  </Box>
}
