type BreadcrumbLink = {href: string; label: string}

/** Top-level pages need no trail; nested pages only need their nearest known parent. */
export function breadcrumbParent(pathname: string, links: BreadcrumbLink[]): BreadcrumbLink | null {
  const path = pathname.replace(/\/+$/, '')
  if (path === '/about') return {href: '/', label: 'המרחב הדיגיטלי'}
  if (path.split('/').filter(Boolean).length < 2) return null
  // Article navigation must not depend on the configurable primary menu.
  if (/^\/articles\/[^/]+$/.test(path)) {
    return links.find(link => link.href === '/articles') ?? {href: '/articles', label: 'מאמרים'}
  }
  if (/^\/systems\/[^/]+$/.test(path)) {
    return links.find(link => link.href === '/systems') ?? {href: '/systems', label: 'מערכות ומדריכים'}
  }
  return links.filter(link => link.href !== '/' && path.startsWith(link.href + '/'))
    .sort((a, b) => b.href.length - a.href.length)[0] ?? null
}
