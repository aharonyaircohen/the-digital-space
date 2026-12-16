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
    <Breadcrumbs aria-label="דף הבית" separator=">" sx={{color: 'var(--on-night-muted)', fontSize: '0.875rem'}}>
      {pathname === '/' ? <Typography component="span" aria-current="page" sx={{fontSize: 'inherit'}}>דף הבית</Typography> : <Link component={NextLink} href="/" color="inherit">דף הבית</Link>}
      {ancestors.map(link => <Link key={link.href} component={NextLink} href={link.href} color="inherit">{link.label}</Link>)}
      {pathname !== '/' && current && <Typography component="span" aria-current="page" sx={{fontSize: 'inherit'}}>{current}</Typography>}
    </Breadcrumbs>
  </Container>
}
