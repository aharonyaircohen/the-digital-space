// Source rich text can carry inline alignment. Reading paragraphs and lists
// follow the document's RTL direction while images and media keep their layout.
export const readingTextStyles = {
  textAlign: 'start',
  '& p, & li': {textAlign: 'start !important', lineHeight: 'var(--lh-body)'},
} as const
