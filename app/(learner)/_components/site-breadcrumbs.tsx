'use client'

import {useEffect, useState} from 'react'
import {usePathname} from 'next/navigation'
import Breadcrumbs from '@mui/material/Breadcrumbs'
import Container from '@mui/material/Container'
import Link from '@mui/material/Link'
import Typography from '@mui/material/Typography'
import NextLink from 'next/link'
import type {SiteHeaderLink} from './site-header'

/** Current labels come from the rendered heading; ancestors reuse menu/course titles. */
export function SiteBreadcrumbs({links}: {links: SiteHeaderLink[]}) {
  const pathname = usePathname()
  const [heading, setHeading] = useState({path: '', text: ''})
  useEffect(() => {
    const update = () => {
      const text = document.querySelector('main h1')?.textContent?.trim() || ''
      setHeading(previous => previous.path === pathname && previous.text === text ? previous : {path: pathname, text})
    }
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.body, {childList: true, subtree: true, characterData: true})
    return () => observer.disconnect()
  }, [pathname])
  const ancestors = links.filter(link => link.href !== '/' && link.href !== pathname && pathname.startsWith(link.href + '/'))
    .sort((a, b) => a.href.length - b.href.length)
  const current = links.find(link => link.href === pathname)?.label || (heading.path === pathname ? heading.text : '')
  return <Container maxWidth="lg" data-site-breadcrumbs sx={{py: 1.5}}>
    <Breadcrumbs onFocusCapture={event => event.target.scrollIntoView({block: 'nearest', inline: 'nearest'})} aria-label="דף הבית" separator=">" maxItems={20} sx={{color: 'var(--on-night-muted)', fontSize: 'var(--fs-small)',
      overflowX: 'auto', overscrollBehaviorX: 'contain', pb: 0.5,
      '& .MuiBreadcrumbs-ol': {flexWrap: 'nowrap', width: 'max-content'},
      '& .MuiBreadcrumbs-li': {flexShrink: 0, whiteSpace: 'nowrap', maxWidth: {xs: '65vw', sm: '32rem'}},
      '& .MuiBreadcrumbs-separator': {flexShrink: 0},
      '& .MuiBreadcrumbs-li > *': {display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 'inherit', lineHeight: '44px'},
      '& a': {minHeight: 'var(--target-min)', minWidth: 'var(--target-min)'},
    }}>
      {pathname === '/' ? <Typography component="span" aria-current="page" sx={{fontSize: 'inherit'}}>דף הבית</Typography> : <Link component={NextLink} href="/" color="inherit">דף הבית</Link>}
      {ancestors.map(link => <Link key={link.href} component={NextLink} href={link.href} title={link.label} color="inherit">{link.label}</Link>)}
      {pathname !== '/' && current && <Typography component="span" aria-current="page" title={current} sx={{fontSize: 'inherit'}}>{current}</Typography>}
    </Breadcrumbs>
  </Container>
}
