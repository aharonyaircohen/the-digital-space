import manualSource from './manual-ro-vortex.json' with {type: 'json'}

// Apply approved visitor copy after the route has checked CMS publication and
// article presence. Existing CMS rows need no write; other guides remain editable.
export function publicSystemArticle(slug: string, article: string): string {
  return slug === 'manual-ro-vortex' ? manualSource.markdown : article
}
