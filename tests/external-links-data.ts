import type {Lesson} from '../payload-types'
const text = (value: string) => ({type: 'text', version: 1, text: value, format: 1, detail: 0, mode: 'normal', style: ''})
export const hrefs = ['https://outside.example.invalid/resource', '/inside', '#inside', 'https://gameofcreation.tech/about', 'https://fixture.example.invalid/path', 'mailto:hi@example.invalid', 'tel:+10000000000', 'https://youtube.com/watch?v=fixture', 'https://youtube.com.evil.invalid/watch']
export function richBody() {
  const links: unknown[] = ['link','autolink'].flatMap(type => hrefs.flatMap(url => [true,false].map(newTab => ({type, version: 3, format: '', indent: 0, direction: 'rtl', fields: {linkType: 'custom', url, newTab}, children: [text(type + ':' + url)]}))))
  links.push(...['link', 'autolink'].map(type => ({type, version: 3, format: '', indent: 0, direction: 'rtl', fields: {linkType: 'internal', doc: {relationTo: 'pages', value: {id: 42, slug: 'fixture'}}, newTab: true}, children: [text('internal document')]})))
  return {root: {type: 'root', version: 1, format: '', indent: 0, direction: 'rtl', children: [{type: 'paragraph', version: 1, format: '', indent: 0, direction: 'rtl', children: links}]}} as unknown as Lesson['body']
}
