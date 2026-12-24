'use client'

import {publicLinkProps} from '../../../site/link-policy'
import Link from '@mui/material/Link'
import Button from '@mui/material/Button'
import NextLink from 'next/link'
import type { LinkProps } from '@mui/material/Link'
import type { ButtonProps } from '@mui/material/Button'

export function LearnerLink(props: LinkProps) {
  return <Link component={NextLink} {...props} {...publicLinkProps(props.href, props.rel)} />
}

export function LearnerButton(props: ButtonProps<'a'> & {ref?: React.Ref<HTMLAnchorElement>}) {
  return <Button component={NextLink} {...props} {...publicLinkProps(props.href, props.rel)} />
}
