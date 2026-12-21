import {publicSystemArticle} from './public-system-article.ts'
import {manualDemoPhoto} from './manual-system-media.ts'
export const manualDemoDescription = 'מערכת הדגמה ביתית המשלבת אוסמוזה הפוכה, כד זכוכית, ורטקס מגנטי והעשרה במימן, כהדגמה של רעיון ולא כמוצר מאושר.'
type PublicSystem = {title: string; description?: string | null; image?: string | null; imageAlt?: string | null; article?: string | null; seo?: {title?: string | null; description?: string | null; image?: string | null} | null}
// Caller must first accept the stored published record and nonempty article.
// This projection never loads, creates or grants access to a system.
export function publicSystemContent<T extends PublicSystem>(slug: string, system: T) {
  if (slug !== 'manual-ro-vortex') return system
  return {...system, article: publicSystemArticle(slug, system.article!), description: manualDemoDescription,
    image: manualDemoPhoto.src, imageAlt: manualDemoPhoto.alt,
    seo:{...system.seo,description:manualDemoDescription,image:manualDemoPhoto.src}}
}
