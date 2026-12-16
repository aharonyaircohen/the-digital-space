import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import index from '../content/articles/index.json' with {type: 'json'}

import {articleTopics} from './articles.ts'
export type ArticleTopic = typeof articleTopics[number]
type Post = {wordpress_id: number; title?: string; excerpt?: string; display_topic?: string}
// Verbatim topicForPost from digital-reality-me-web/scripts/posts.mjs.
export function topicForPost(post: Post): ArticleTopic {
  if (articleTopics.includes(post.display_topic as ArticleTopic)) return post.display_topic as ArticleTopic
  const title = post.title || (Number(post.wordpress_id) === 4564 ? 'טבלה מורחבת — השקט הפנימי' : '')
  const text = `${title} ${post.excerpt || ''}`.normalize('NFD').replace(/\p{M}/gu, '')
  if (/אוכל|אכילה|תזונה|מלח/.test(text)) return 'תזונה'
  if (/נפש|תודעה|ילד.{0,5}פנימי|שקט.{0,6}פנימי|מוח|עץ הצללים|מראות|שליטה|מדיטציה/.test(text)) return 'תודעה'
  if (/מים|שתייה|שתיה|סינון|אוסמוזה|וורטקס|מרווים|התייבשות|ימה|נחושת|בצורת תאית|שקית התה|מיקרו קלסטרינג/.test(text)) return 'מים'
  return 'בריאות'
}
export function articleSource() {
  return index.posts.map(post => {
    const root = new URL('../content/articles/' + post.path + '/', import.meta.url)
    const metadata = JSON.parse(readFileSync(new URL('metadata.json', root), 'utf8')) as Post & {
      status: string; published_at: string; featured_media_source_url: string;
      media: {file: string; source_url: string; mime_type: string}[]
    }
    if (metadata.status !== 'publish' || metadata.wordpress_id !== post.wordpress_id) throw new Error('Article source mismatch')
    return {post, metadata, root, html: readFileSync(new URL('source.html', root), 'utf8'),
      title: metadata.title || post.title || 'טבלה מורחבת — השקט הפנימי',
      topic: topicForPost({...post, ...metadata}),
      hero: metadata.media.find(m => m.source_url === metadata.featured_media_source_url) || metadata.media[0]}
  })
}
export function sourceFile(root: URL, file: string) {
  const url = new URL(file, root)
  if (!url.href.startsWith(root.href)) throw new Error('Invalid article asset path')
  return fileURLToPath(url)
}
